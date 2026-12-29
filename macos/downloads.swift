import Foundation
import WebKit

/// Saves what the page downloads (an exported conversation) where the user chooses, and says how it went.
///
/// WebKit refuses to write over a file that is already there and fails the download with `NSURLErrorCancelled`,
/// which says nothing: the old file stayed and the user was told nothing. So a file the user agreed to replace is
/// moved aside before the download starts, deleted once it has been saved, and put back if it fails.
final class DownloadSaver: NSObject, WKDownloadDelegate {
	/// Ask where to save `suggestedFilename`; nil when the user declines. Called on the main thread.
	typealias Choose = (_ suggestedFilename: String, _ done: @escaping (URL?) -> Void) -> Void
	enum Stage: String { case choosing, running, ok, failed, aborted }

	private struct Saving {
		let url: URL
		/// Where the file that was at `url` waits until the download is known to have worked.
		let previous: URL?
		let version: String?
		var resumed = false
	}

	private let choose: Choose
	private let saved: (URL) -> Void
	private let failed: (_ title: String, _ detail: String) -> Void
	/// The language of the alerts' titles: the page's (#232).
	private let language: () -> ShellLanguage
	private let report: ((WKDownload, Stage) -> Void)?
	private let mayResume: ((WKDownload, NSError) -> Bool)?
	private var saving: [ObjectIdentifier: Saving] = [:]

	init(
		choose: @escaping Choose, saved: @escaping (URL) -> Void, failed: @escaping (_ title: String, _ detail: String) -> Void,
		language: @escaping () -> ShellLanguage, mayResume: ((WKDownload, NSError) -> Bool)? = nil,
		report: ((WKDownload, Stage) -> Void)? = nil
	) {
		self.choose = choose
		self.saved = saved
		self.failed = failed
		self.language = language
		self.report = report
		self.mayResume = mayResume
	}

	private func words(en: String, zh: String) -> String { language() == .zh ? zh : en }

	func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
		decisionHandler: @escaping (WKDownload.RedirectPolicy) -> Void) {
		decisionHandler(mayResume == nil ? .allow : .cancel)
	}

	func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
		let http = response as? HTTPURLResponse
		let version = http?.value(forHTTPHeaderField: "ETag")
		if let current = saving[ObjectIdentifier(download)], current.resumed {
			guard let http, http.statusCode == 206 || http.statusCode == 200, current.version == version,
				response.url == download.originalRequest?.url else { return completionHandler(nil) }
			return completionHandler(current.url)
		}
		report?(download, .choosing)
		choose(suggestedFilename) { [weak self] url in
			guard let self else { return completionHandler(nil) }
			guard let url else {
				self.report?(download, .aborted)
				return completionHandler(nil)
			}
			let fileManager = FileManager.default
			var previous: URL?
			if fileManager.fileExists(atPath: url.path) {
				let aside = url.deletingLastPathComponent()
					.appendingPathComponent(".\(url.lastPathComponent).replaced-\(UUID().uuidString)")
				do {
					try fileManager.moveItem(at: url, to: aside)
					previous = aside
				} catch {
					let name = url.lastPathComponent
					self.report?(download, .failed)
					self.failed(self.words(en: "Could not replace “\(name)”", zh: "无法替换“\(name)”"), error.localizedDescription)
					return completionHandler(nil)
				}
			}
			self.saving[ObjectIdentifier(download)] = Saving(url: url, previous: previous, version: version)
			self.report?(download, .running)
			completionHandler(url)
		}
	}

	func downloadDidFinish(_ download: WKDownload) {
		guard let saving = saving.removeValue(forKey: ObjectIdentifier(download)) else { return }
		if let previous = saving.previous { try? FileManager.default.removeItem(at: previous) }
		report?(download, .ok)
		saved(saving.url)
	}

	func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
		guard let saving = saving.removeValue(forKey: ObjectIdentifier(download)) else {
			// No destination yet: the user closed the save sheet, which cancels the download. Anything else is news.
			let cancelled = (error as NSError).domain == NSURLErrorDomain && (error as NSError).code == NSURLErrorCancelled
			report?(download, cancelled ? .aborted : .failed)
			if !cancelled { failed(words(en: "The download failed", zh: "下载失败"), error.localizedDescription) }
			return
		}
		if !saving.resumed, let version = saving.version, let data = resumeData, !data.isEmpty,
			let web = download.webView, let original = download.originalRequest?.url,
			URLComponents(url: original, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "version" })?.value == version,
			mayResume?(download, error as NSError) == true {
			web.resumeDownload(fromResumeData: data) { [self] resumed in
				var next = saving
				next.resumed = true
				self.saving[ObjectIdentifier(resumed)] = next
				resumed.delegate = self
				report?(resumed, .running)
			}
			return
		}
		let fileManager = FileManager.default
		// What WebKit began writing is not a file worth keeping; the one that was there before is.
		try? fileManager.removeItem(at: saving.url)
		if let previous = saving.previous { try? fileManager.moveItem(at: previous, to: saving.url) }
		report?(download, .failed)
		let name = saving.url.lastPathComponent
		failed(words(en: "Could not save “\(name)”", zh: "无法保存“\(name)”"), error.localizedDescription)
	}
}
