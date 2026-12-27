#import "PageDialog.h"

@implementation OmpPageDialog {
  NSString* _title;
  NSString* _message;
  NSString* _prompt;
  BOOL _canCancel;
  void (^_reply)(BOOL, NSString*);
  NSAlert* _sheet;
  __weak NSWindow* _parent;
}

- (instancetype)initWithTitle:(NSString*)title
                      message:(NSString*)message
                       prompt:(NSString*)prompt
                    canCancel:(BOOL)canCancel
                        reply:(void (^)(BOOL, NSString*))reply {
  if ((self = [super init])) {
    _title = title;
    _message = message;
    _prompt = prompt;
    _canCancel = canCancel;
    _reply = [reply copy];
  }
  return self;
}

- (void)windowBecameKey:(NSNotification*)notification {
  [self hide];
  [self showInWindow:notification.object];
}

- (void)showInWindow:(NSWindow*)parent {
  if (_parent || !_reply) return;
  _parent = parent;
  // Attaching a sheet can order its parent back on screen. Never reopen a hidden or minimized window.
  if (!parent.visible || parent.miniaturized) {
    [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(windowBecameKey:)
                                              name:NSWindowDidBecomeKeyNotification object:parent];
    return;
  }
  _sheet = [[NSAlert alloc] init];
  _sheet.messageText = _title;
  _sheet.informativeText = _message;
  [_sheet addButtonWithTitle:@"OK"];
  if (_canCancel) [_sheet addButtonWithTitle:@"Cancel"].keyEquivalent = @"\e";
  if (_prompt) {
    NSTextField* field = [[NSTextField alloc] initWithFrame:NSMakeRect(0, 0, 300, 24)];
    field.stringValue = _prompt;
    _sheet.accessoryView = field;
    _sheet.window.initialFirstResponder = field;
  }
  __weak OmpPageDialog* owner = self;
  __weak NSAlert* presented = _sheet;
  [_sheet beginSheetModalForWindow:parent completionHandler:^(NSModalResponse response) {
    OmpPageDialog* dialog = owner;
    // A completion can arrive after hide, even after the question moved to another window.
    if (!dialog || !dialog->_sheet || dialog->_sheet != presented) return;
    NSString* input = [(NSTextField*)dialog->_sheet.accessoryView stringValue] ?: @"";
    auto reply = dialog->_reply;
    dialog->_sheet = nil;
    dialog->_parent = nil;
    dialog->_reply = nil;
    reply(response == NSAlertFirstButtonReturn, input);
  }];
}

- (void)hide {
  NSAlert* sheet = _sheet;
  if (!sheet) {
    [NSNotificationCenter.defaultCenter removeObserver:self name:NSWindowDidBecomeKeyNotification object:_parent];
    _parent = nil;
    return;
  }
  _sheet = nil;
  if (_prompt) _prompt = [(NSTextField*)sheet.accessoryView stringValue];
  // sheetParent can still be nil while this alert is queued behind a different sheet.
  [_parent endSheet:sheet.window returnCode:NSModalResponseCancel];
  _parent = nil;
}

- (void)dismiss {
  [self hide];
  _reply = nil;
}

@end
