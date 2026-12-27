#import <Cocoa/Cocoa.h>

NS_ASSUME_NONNULL_BEGIN

/// One outstanding question from a browser page. The page can move between windows
/// while it waits; DevTools can answer it with or without a sheet on screen.
@interface OmpPageDialog : NSObject
- (instancetype)initWithTitle:(NSString*)title
                      message:(NSString*)message
                       prompt:(nullable NSString*)prompt
                    canCancel:(BOOL)canCancel
                        reply:(void (^)(BOOL accepted, NSString* input))reply;
- (void)showInWindow:(NSWindow*)parent;
- (void)hide;
/// The page closed, navigated or received its answer through DevTools.
- (void)dismiss;
@end

NS_ASSUME_NONNULL_END
