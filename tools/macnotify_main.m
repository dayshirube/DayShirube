#import <AppKit/AppKit.h>

@interface NotificationDelegate : NSObject <NSApplicationDelegate>
@end

// Must match OPEN_NOTE in tools/mac_desktop/DayShirube.swift.
static NSString *const OpenInDesktopNote = @"com.dayshirube.app.open";

// The desktop app that owns this helper: "<id>.notifications" lives inside "<id>";
// the source-checkout copy (".notifications.dev") pairs with the default app id.
static NSString *DesktopBundleID(void) {
    NSString *own = NSBundle.mainBundle.bundleIdentifier ?: @"";
    NSString *suffix = @".notifications";
    if ([own hasSuffix:suffix] && own.length > suffix.length) {
        return [own substringToIndex:own.length - suffix.length];
    }
    return @"com.dayshirube.app";
}

// Hand the link to the running desktop app so it opens in its own window, not the browser.
static BOOL OpenInDesktopApp(NSURL *url) {
    NSRunningApplication *desktop =
        [NSRunningApplication runningApplicationsWithBundleIdentifier:DesktopBundleID()].firstObject;
    if (!desktop) {
        return NO;
    }
    [NSDistributedNotificationCenter.defaultCenter postNotificationName:OpenInDesktopNote
                                                                  object:url.absoluteString
                                                                userInfo:nil
                                                      deliverImmediately:YES];
    [desktop activateWithOptions:NSApplicationActivateAllWindows];
    return YES;
}

@implementation NotificationDelegate
- (void)applicationDidFinishLaunching:(NSNotification *)event {
    NSUserNotification *notification = event.userInfo[NSApplicationLaunchUserNotificationKey];
    NSURL *url = [NSURL URLWithString:notification.userInfo[@"url"] ?: @""];
    // Only open browser links that were attached by DayShirube.
    if ([url.scheme isEqualToString:@"http"] || [url.scheme isEqualToString:@"https"]) {
        if (!OpenInDesktopApp(url)) {
            [NSWorkspace.sharedWorkspace openURL:url];
        }
    }
    [NSApp terminate:nil];
}
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc > 1 && strcmp(argv[1], "--notify") == 0) {
            if (argc != 7) {
                return 2;
            }
            NSUserNotification *notification = [[NSUserNotification alloc] init];
            notification.title = @(argv[2]);
            notification.informativeText = @(argv[3]);
            if (argv[4][0]) {
                notification.userInfo = @{@"url": @(argv[4])};
            }
            if (argv[5][0]) {
                notification.identifier = @(argv[5]);
            }
            // NSUserNotification accepts built-in macOS sounds by name and nil for silence.
            notification.soundName = argv[6][0] ? @(argv[6]) : nil;
            notification.hasActionButton = NO;
            [NSUserNotificationCenter.defaultUserNotificationCenter deliverNotification:notification];
            // Give Notification Center time to receive the request before this process exits.
            [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:1]];
            return 0;
        }

        // LaunchServices opens the sender without command-line arguments on a notification click.
        NotificationDelegate *delegate = [[NotificationDelegate alloc] init];
        NSApplication *app = NSApplication.sharedApplication;
        app.delegate = delegate;
        [app run];
    }
    return 0;
}
