#import "PageDialog.h"

// AppKit otherwise constrains a newly attached sheet back onto the nearest screen.
@interface OffscreenHost : NSWindow
@end

@implementation OffscreenHost
- (NSRect)constrainFrameRect:(NSRect)frame toScreen:(NSScreen*)screen {
  return frame;
}
- (void)beginSheet:(NSWindow*)sheet completionHandler:(void (^)(NSModalResponse))completion {
  sheet.alphaValue = 0;
  sheet.ignoresMouseEvents = YES;
  sheet.animationBehavior = NSWindowAnimationBehaviorNone;
  [super beginSheet:sheet completionHandler:completion];
}
@end

static NSWindow* host() {
  NSWindow* window = [[OffscreenHost alloc] initWithContentRect:NSMakeRect(-20000, -20000, 900, 600)
                                                     styleMask:NSWindowStyleMaskBorderless
                                                       backing:NSBackingStoreBuffered
                                                         defer:NO];
  window.alphaValue = 0;
  window.ignoresMouseEvents = YES;
  return window;
}

static void waitFor(bool (^ready)()) {
  NSDate* deadline = [NSDate dateWithTimeIntervalSinceNow:3];
  while (!ready() && deadline.timeIntervalSinceNow > 0)
    [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
  if (!ready()) {
    fprintf(stderr, "Sheet did not open or close as expected\n");
    exit(1);
  }
}

int main() {
  @autoreleasepool {
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
    // This command-line harness has no bundle icon. Give NSAlert the app's real icon instead of
    // asking the hosted Mac's IconServices for a generic one over synchronous XPC.
    __attribute__((objc_precise_lifetime)) NSImage* icon = [[NSImage alloc] initWithContentsOfFile:@"macos/icon.png"];
    if (!icon) return 4;
    [icon setName:NSImageNameApplicationIcon];
    NSWindow* first = host();
    NSWindow* second = host();
    NSMutableArray* replies = [NSMutableArray array];
    auto question = ^(NSString* name, NSString* prompt) {
      return [[OmpPageDialog alloc] initWithTitle:@"Browser" message:name prompt:prompt canCancel:YES
                                            reply:^(BOOL accepted, NSString* input) {
                                              [replies addObject:@[name, @(accepted), input]];
                                            }];
    };

    OmpPageDialog* hidden = question(@"hidden", nil);
    [hidden showInWindow:first];
    if (first.visible || first.sheets.count) return 2;
    [hidden dismiss];
    [first orderBack:nil];
    [second orderBack:nil];

    // A remote answer comes in while the question is on screen. It must not turn into a second, local Cancel.
    OmpPageDialog* answered = question(@"remote", nil);
    [answered showInWindow:first];
    waitFor(^{ return first.attachedSheet != nil; });
    for (NSScreen* screen in NSScreen.screens) {
      NSWindow* sheet = first.attachedSheet;
      if (sheet.visible && sheet.alphaValue && NSIntersectsRect(sheet.frame, screen.frame)) return 3;
    }
    [answered dismiss];
    waitFor(^{ return first.sheets.count == 0; });

    // Move a pending prompt while AppKit still has the first sheet's completion. Keep the person's edit.
    OmpPageDialog* prompt = question(@"prompt", @"original");
    [prompt showInWindow:first];
    waitFor(^{ return first.attachedSheet != nil; });
    [(NSTextField*)first.attachedSheet.initialFirstResponder setStringValue:@"edited"];
    [prompt hide];
    [prompt showInWindow:second];
    waitFor(^{ return first.sheets.count == 0 && second.attachedSheet != nil; });
    [second endSheet:second.attachedSheet returnCode:NSAlertFirstButtonReturn];
    waitFor(^{ return second.sheets.count == 0 && replies.count >= 1; });

    OmpPageDialog* cancelled = question(@"confirm", nil);
    [cancelled showInWindow:first];
    waitFor(^{ return first.attachedSheet != nil; });
    [first endSheet:first.attachedSheet returnCode:NSAlertSecondButtonReturn];
    waitFor(^{ return first.sheets.count == 0 && replies.count >= 2; });
    NSData* result = [NSJSONSerialization dataWithJSONObject:replies options:0 error:nil];
    [NSFileHandle.fileHandleWithStandardOutput writeData:result];
  }
}
