#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <QuartzCore/QuartzCore.h>
#include <dlfcn.h>

typedef NSDictionary *(*ApplyFunction)(NSWindow *, NSDictionary *);
typedef NSDictionary *(*UndoFunction)(NSWindow *);
static ApplyFunction Apply;
static UndoFunction Undo;
static void Check(BOOL condition, NSString *message) { if (!condition) { fprintf(stderr, "FAIL: %s\n", message.UTF8String); exit(1); } }
static NSDictionary *Plan(void) {
    NSString *html = @"<style>.cat{position:absolute;bottom:4px;width:32px;height:24px;background:#272525;image-rendering:pixelated;animation:bob 1s steps(2) infinite}.cat:before{content:'';position:absolute;left:0;top:-8px;width:8px;height:8px;background:#272525;box-shadow:24px 0 #272525}.cat:after{content:'';position:absolute;left:6px;top:6px;width:4px;height:4px;background:#ffd739;box-shadow:16px 0 #ffd739}@keyframes bob{to{transform:translateY(-4px)}}@media(prefers-reduced-motion:reduce){.cat{animation:none}}</style><div class='cat' style='left:10%'></div><div class='cat' style='left:48%;animation-delay:.3s'></div><div class='cat' style='left:83%;animation-delay:.6s'></div>";
    return @{ @"version": @1, @"styles": @[
        @{ @"identifier": @"content", @"background": @"#d9ead7" },
        @{ @"identifier": @"editor", @"background": @"#fff4df", @"textColor": @"#4e345f", @"fontSize": @22 },
        @{ @"identifier": @"scroll", @"borderColor": @"#9f7eac", @"borderWidth": @3, @"cornerRadius": @14 }
    ], @"decorations": @[@{ @"anchor": @"content", @"edge": @"bottom", @"height": @48, @"html": html }] };
}

@interface LabController : NSObject <NSApplicationDelegate>
@property NSWindow *window;
@property NSTextView *editor;
- (void)apply:(id)sender;
- (void)undo:(id)sender;
@end
@implementation LabController
- (void)apply:(id)sender { NSDictionary *result = Apply(self.window, Plan()); if (![result[@"ok"] boolValue]) NSLog(@"%@", result); }
- (void)undo:(id)sender { Undo(self.window); }
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app { return YES; }
@end

static LabController *CreateLab(void) {
    LabController *controller = [LabController new];
    NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 720, 480) styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable backing:NSBackingStoreBuffered defer:NO];
    window.title = @"BeeDazzle Native Style Lab — separate test app";
    window.releasedWhenClosed = NO; window.minSize = NSMakeSize(420, 320);
    controller.window = window;
    NSTextField *title = [NSTextField labelWithString:@"A real AppKit editor. Style its existing window."];
    title.frame = NSMakeRect(24, 427, 670, 28); title.autoresizingMask = NSViewWidthSizable | NSViewMinYMargin;
    title.font = [NSFont boldSystemFontOfSize:20]; [window.contentView addSubview:title];
    NSScrollView *scroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(24, 100, 672, 304)];
    scroll.identifier = @"scroll"; scroll.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    scroll.hasVerticalScroller = YES; scroll.drawsBackground = YES;
    NSTextView *editor = [[NSTextView alloc] initWithFrame:scroll.contentView.bounds];
    editor.identifier = @"editor"; editor.string = @"Keep typing here. This is the original native text editor.\n\nApply style changes its background, text and font, and adds animated cats inside this window. Undo restores its appearance without deleting your edits.";
    editor.font = [NSFont systemFontOfSize:16]; editor.textContainerInset = NSMakeSize(14, 14);
    editor.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    editor.verticallyResizable = YES; editor.horizontallyResizable = NO;
    editor.textContainer.widthTracksTextView = YES;
    scroll.documentView = editor; controller.editor = editor; [window.contentView addSubview:scroll];
    NSButton *apply = [NSButton buttonWithTitle:@"Apply style" target:controller action:@selector(apply:)];
    apply.frame = NSMakeRect(24, 56, 140, 32); [window.contentView addSubview:apply];
    NSButton *undo = [NSButton buttonWithTitle:@"Undo appearance" target:controller action:@selector(undo:)];
    undo.frame = NSMakeRect(180, 56, 170, 32); [window.contentView addSubview:undo];
    return controller;
}

static void Tests(LabController *lab) {
    NSWindow *window = lab.window; NSTextView *editor = lab.editor;
    NSView *content = window.contentView; NSColor *original = editor.backgroundColor; NSColor *textColor = editor.textColor; NSFont *font = editor.font;
    NSArray *children = content.subviews; NSUInteger count = NSApp.windows.count;
    [window makeFirstResponder:editor]; NSResponder *responder = window.firstResponder;
    Check([Apply(window, Plan())[@"ok"] boolValue], @"plan applied");
    Check(window.contentView == content && editor.window == window, @"original window, root view and editor retained");
    Check(NSApp.windows.count == count && window.childWindows.count == 0, @"no new or child windows created");
    Check(window.firstResponder == responder, @"typing focus preserved");
    Check(editor.font.pointSize == 22 && ![editor.backgroundColor isEqual:original], @"native editor styling changed");
    NSView *decoration = [content.subviews filteredArrayUsingPredicate:[NSPredicate predicateWithBlock:^BOOL(NSView *v, NSDictionary *_) { return [v.identifier isEqual:@"beedazzle.native-decoration"]; }]].firstObject;
    Check(decoration && decoration.window == window && decoration.superview == content, @"decoration is a subview of the existing window");
    Check([decoration hitTest:NSMakePoint(10, 10)] == nil, @"decoration does not intercept clicks");
    Check(![(WKWebView *)decoration configuration].defaultWebpagePreferences.allowsContentJavaScript, @"decoration scripts disabled");
    Check(![(WKWebView *)decoration configuration].websiteDataStore.persistent, @"decoration has no persistent browser session");
    [window setContentSize:NSMakeSize(900, 600)]; [content layoutSubtreeIfNeeded];
    Check(fabs(decoration.frame.size.width - content.bounds.size.width) < 1, @"decoration resizes with its own window");
    Check(fabs(NSMinY(decoration.frame) - NSMinY(content.bounds)) < 1, @"decoration stays at the bottom");
    NSDictionary *bad = @{ @"version": @1, @"styles": @[@{ @"identifier": @"editor", @"background": @"#000000" }, @{ @"identifier": @"missing", @"opacity": @0 }] };
    NSColor *styled = editor.backgroundColor;
    Check(![Apply(window, bad)[@"ok"] boolValue] && [editor.backgroundColor isEqual:styled] && decoration.superview == content, @"invalid plan leaves existing appearance untouched");
    NSSecureTextField *secret = [[NSSecureTextField alloc] initWithFrame:NSZeroRect]; secret.identifier = @"secret"; [content addSubview:secret];
    Check(![Apply(window, @{ @"version": @1, @"styles": @[@{ @"identifier": @"secret", @"opacity": @0 }] })[@"ok"] boolValue], @"secure controls excluded"); [secret removeFromSuperview];
    NSTextField *duplicate = [NSTextField labelWithString:@"duplicate"]; duplicate.identifier = @"editor"; [content addSubview:duplicate];
    Check(![Apply(window, Plan())[@"ok"] boolValue], @"ambiguous identifier rejected"); [duplicate removeFromSuperview];
    editor.string = @"A document edit made after styling must survive Undo.";
    Check([Undo(window)[@"ok"] boolValue], @"undo succeeds");
    Check(window.contentView == content && [content.subviews isEqual:children], @"undo removes only the decoration");
    Check([editor.backgroundColor isEqual:original] && [editor.textColor isEqual:textColor] && [editor.font isEqual:font], @"native appearance restored");
    Check([editor.string hasPrefix:@"A document edit made after"], @"document content preserved");
    Check([Apply(window, Plan())[@"ok"] boolValue] && [Apply(window, Plan())[@"ok"] boolValue] && content.subviews.count == children.count + 1, @"reapply replaces the previous style without stacking");
    Undo(window);
    fprintf(stdout, "PASS: dynamically loaded native styling; same NSWindow and editor; no child/pop-up windows; focus, resizing, click-through, validation, reapply, Undo and document preservation.\n");
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        NSString *library = [NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"BeeDazzleNativeStyle.dylib"];
        void *handle = dlopen(library.fileSystemRepresentation, RTLD_NOW | RTLD_LOCAL);
        if (!handle) { fprintf(stderr, "%s\n", dlerror()); return 1; }
        Apply = (ApplyFunction)dlsym(handle, "BDNativeStyleApply"); Undo = (UndoFunction)dlsym(handle, "BDNativeStyleUndo");
        Check(Apply && Undo, @"native module loaded");
        LabController *lab = CreateLab();
        if (argc > 1 && strcmp(argv[1], "--test") == 0) { Tests(lab); return 0; }
        NSApp.delegate = lab; [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
        NSMenu *menu = [NSMenu new]; NSMenuItem *item = [NSMenuItem new]; [menu addItem:item];
        NSMenu *appMenu = [NSMenu new]; [appMenu addItemWithTitle:@"Quit Native Style Lab" action:@selector(terminate:) keyEquivalent:@"q"]; item.submenu = appMenu; NSApp.mainMenu = menu;
        [lab.window center]; [lab.window makeKeyAndOrderFront:nil]; [NSApp activateIgnoringOtherApps:YES]; [NSApp run];
    }
    return 0;
}
