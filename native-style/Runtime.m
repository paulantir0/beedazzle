#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>

// This module is loaded by a participating app. It never attaches to another
// process and never creates a window. All edits belong to the caller's NSWindow.
@interface BDDecoration : WKWebView <WKNavigationDelegate>
@end
@implementation BDDecoration
- (NSView *)hitTest:(NSPoint)point { return nil; }
- (BOOL)acceptsFirstResponder { return NO; }
- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action decisionHandler:(void (^)(WKNavigationActionPolicy))reply {
    reply([action.request.URL.absoluteString isEqualToString:@"about:blank"] ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
@end

@interface BDStyleSession : NSObject
@property NSMutableArray<NSDictionary *> *snapshots;
@property NSMutableArray<NSView *> *decorations;
@end
@implementation BDStyleSession
- (instancetype)init { if ((self = [super init])) { _snapshots = [NSMutableArray new]; _decorations = [NSMutableArray new]; } return self; }
@end

static const void *SessionKey = &SessionKey;
static NSDictionary *Fail(NSString *reason) { return @{ @"ok": @NO, @"error": reason }; }
static id Box(id value) { return value ?: NSNull.null; }
static id Unbox(id value) { return value == NSNull.null ? nil : value; }
static BOOL String(id value) { return [value isKindOfClass:NSString.class]; }
static BOOL Number(id value, double min, double max) {
    return [value isKindOfClass:NSNumber.class] && CFGetTypeID((__bridge CFTypeRef)value) != CFBooleanGetTypeID() && isfinite([value doubleValue]) && [value doubleValue] >= min && [value doubleValue] <= max;
}
static NSColor *Color(id value) {
    if (!String(value) || ![@[@7, @9] containsObject:@([value length])] || ![value hasPrefix:@"#"]) return nil;
    NSString *hex = [value substringFromIndex:1];
    if ([hex rangeOfCharacterFromSet:[[NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdefABCDEF"] invertedSet]].location != NSNotFound) return nil;
    unsigned long long rgba = 0; if (![[NSScanner scannerWithString:hex] scanHexLongLong:&rgba]) return nil;
    if (hex.length == 6) rgba = (rgba << 8) | 255;
    return [NSColor colorWithSRGBRed:((rgba >> 24) & 255) / 255.0 green:((rgba >> 16) & 255) / 255.0 blue:((rgba >> 8) & 255) / 255.0 alpha:(rgba & 255) / 255.0];
}
static BOOL Protected(NSView *view) {
    for (NSView *v = view; v; v = v.superview) if ([v isKindOfClass:NSSecureTextField.class]) return YES;
    return NO;
}
static void Find(NSView *root, NSString *identifier, NSMutableArray *found, NSUInteger *visited) {
    if (++*visited > 10000 || Protected(root)) return;
    if ([root.identifier isEqualToString:identifier]) [found addObject:root];
    for (NSView *child in root.subviews) Find(child, identifier, found, visited);
}
static NSView *Resolve(NSWindow *window, id identifier) {
    if (!String(identifier) || [identifier length] == 0 || [identifier length] > 200) return nil;
    if ([identifier isEqualToString:@"content"]) return window.contentView;
    NSMutableArray *found = [NSMutableArray new]; NSUInteger visited = 0;
    Find(window.contentView, identifier, found, &visited);
    return visited <= 10000 && found.count == 1 ? found[0] : nil;
}
static NSDictionary *Snapshot(NSView *view) {
    NSMutableDictionary *row = [@{ @"view": view, @"wantsLayer": @(view.wantsLayer), @"alpha": @(view.alphaValue),
        @"layerBackground": Box(view.layer.backgroundColor ? [NSColor colorWithCGColor:view.layer.backgroundColor] : nil),
        @"borderColor": Box(view.layer.borderColor ? [NSColor colorWithCGColor:view.layer.borderColor] : nil),
        @"borderWidth": @(view.layer.borderWidth), @"cornerRadius": @(view.layer.cornerRadius), @"clips": @(view.layer.masksToBounds) } mutableCopy];
    if ([view isKindOfClass:NSTextField.class] || [view isKindOfClass:NSTextView.class]) {
        id text = view; row[@"textColor"] = Box([text textColor]); row[@"font"] = Box([text font]);
        row[@"backgroundColor"] = Box([text backgroundColor]); row[@"drawsBackground"] = @([text drawsBackground]);
    } else if ([view isKindOfClass:NSScrollView.class]) {
        NSScrollView *scroll = (id)view; row[@"backgroundColor"] = Box(scroll.backgroundColor); row[@"drawsBackground"] = @(scroll.drawsBackground);
    } else if ([view isKindOfClass:NSButton.class]) {
        NSButton *button = (id)view; row[@"tint"] = Box(button.contentTintColor); row[@"font"] = Box(button.font);
    }
    return row;
}
static void Restore(NSDictionary *row) {
    NSView *view = row[@"view"];
    view.alphaValue = [row[@"alpha"] doubleValue];
    view.layer.backgroundColor = [Unbox(row[@"layerBackground"]) CGColor];
    view.layer.borderColor = [Unbox(row[@"borderColor"]) CGColor];
    view.layer.borderWidth = [row[@"borderWidth"] doubleValue];
    view.layer.cornerRadius = [row[@"cornerRadius"] doubleValue];
    view.layer.masksToBounds = [row[@"clips"] boolValue];
    if (row[@"textColor"]) [(id)view setTextColor:Unbox(row[@"textColor"])];
    if (row[@"backgroundColor"]) [(id)view setBackgroundColor:Unbox(row[@"backgroundColor"])];
    if (row[@"drawsBackground"]) [(id)view setDrawsBackground:[row[@"drawsBackground"] boolValue]];
    if (row[@"font"]) [(id)view setFont:Unbox(row[@"font"])];
    if (row[@"tint"]) [(NSButton *)view setContentTintColor:Unbox(row[@"tint"])];
    view.wantsLayer = [row[@"wantsLayer"] boolValue];
    view.needsDisplay = YES;
}

__attribute__((visibility("default"))) NSDictionary *BDNativeStyleUndo(NSWindow *window) {
    if (!NSThread.isMainThread || !window) return Fail(@"Call on the app's main thread with its own window.");
    BDStyleSession *session = objc_getAssociatedObject(window, SessionKey);
    for (NSView *view in session.decorations) [view removeFromSuperview];
    for (NSDictionary *row in [session.snapshots reverseObjectEnumerator]) Restore(row);
    objc_setAssociatedObject(window, SessionKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    return @{ @"ok": @YES, @"sameWindow": @YES, @"restored": @(session != nil) };
}

__attribute__((visibility("default"))) NSDictionary *BDNativeStyleApply(NSWindow *window, NSDictionary *plan) {
    if (!NSThread.isMainThread || !window.contentView) return Fail(@"Call on the app's main thread with its own content window.");
    if (![plan isKindOfClass:NSDictionary.class] || ![plan[@"version"] isEqual:@1]) return Fail(@"Expected style plan version 1.");
    for (NSString *key in plan) if (![@[@"version", @"styles", @"decorations"] containsObject:key]) return Fail(@"Unknown style plan key.");
    NSArray *styles = plan[@"styles"] ?: @[], *decorations = plan[@"decorations"] ?: @[];
    if (![styles isKindOfClass:NSArray.class] || styles.count > 128 || ![decorations isKindOfClass:NSArray.class] || decorations.count > 8) return Fail(@"Too many styles or decorations.");
    NSMutableArray *resolved = [NSMutableArray new], *anchors = [NSMutableArray new];
    // Resolve and validate the entire plan before undoing or changing anything.
    for (NSDictionary *style in styles) {
        if (![style isKindOfClass:NSDictionary.class]) return Fail(@"A style must be an object.");
        NSView *view = Resolve(window, style[@"identifier"]);
        if (!view) return Fail(@"A style identifier is missing, ambiguous or protected.");
        for (NSString *key in style) {
            id value = style[key];
            if ([key isEqual:@"identifier"]) continue;
            if ([@[@"background", @"textColor", @"borderColor"] containsObject:key]) {
                if (!Color(value)) return Fail(@"Colors must be #RRGGBB or #RRGGBBAA.");
                if ([key isEqual:@"textColor"] && ![view isKindOfClass:NSTextField.class] && ![view isKindOfClass:NSTextView.class] && ![view isKindOfClass:NSButton.class]) return Fail(@"This native view does not expose text color.");
            } else if ([key isEqual:@"fontSize"]) {
                if (!Number(value, 6, 96) || (![view isKindOfClass:NSTextField.class] && ![view isKindOfClass:NSTextView.class] && ![view isKindOfClass:NSButton.class])) return Fail(@"This view cannot use that font size.");
            } else if ([key isEqual:@"cornerRadius"] || [key isEqual:@"borderWidth"]) {
                if (!Number(value, 0, 200)) return Fail(@"Invalid border or corner size.");
            } else if ([key isEqual:@"opacity"]) {
                if (!Number(value, 0, 1)) return Fail(@"Opacity must be between zero and one.");
            } else return Fail(@"Unsupported native style property.");
        }
        [resolved addObject:view];
    }
    for (NSDictionary *decoration in decorations) {
        if (![decoration isKindOfClass:NSDictionary.class]) return Fail(@"A decoration must be an object.");
        for (NSString *key in decoration) if (![@[@"anchor", @"html", @"height", @"edge"] containsObject:key]) return Fail(@"Unsupported decoration property.");
        NSView *anchor = Resolve(window, decoration[@"anchor"] ?: @"content");
        if (!anchor || !String(decoration[@"html"]) || [decoration[@"html"] length] > 250000 || !Number(decoration[@"height"], 1, 600) || ![@[@"top", @"bottom"] containsObject:decoration[@"edge"] ?: @"bottom"]) return Fail(@"Invalid decoration, anchor, edge or height.");
        [anchors addObject:anchor];
    }
    BDNativeStyleUndo(window);
    BDStyleSession *session = [BDStyleSession new];
    objc_setAssociatedObject(window, SessionKey, session, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    @try {
        for (NSUInteger index = 0; index < styles.count; index++) {
            NSDictionary *style = styles[index]; NSView *view = resolved[index];
            [session.snapshots addObject:Snapshot(view)]; view.wantsLayer = YES;
            if (style[@"background"]) {
                NSColor *color = Color(style[@"background"]); view.layer.backgroundColor = color.CGColor;
                if ([view isKindOfClass:NSTextField.class] || [view isKindOfClass:NSTextView.class] || [view isKindOfClass:NSScrollView.class]) { [(id)view setBackgroundColor:color]; [(id)view setDrawsBackground:YES]; }
            }
            if (style[@"textColor"]) {
                NSColor *color = Color(style[@"textColor"]);
                if ([view isKindOfClass:NSButton.class]) [(NSButton *)view setContentTintColor:color]; else [(id)view setTextColor:color];
            }
            if (style[@"fontSize"]) { NSFont *font = [(id)view font] ?: [NSFont systemFontOfSize:13]; [(id)view setFont:[[NSFontManager sharedFontManager] convertFont:font toSize:[style[@"fontSize"] doubleValue]]]; }
            if (style[@"cornerRadius"]) { view.layer.cornerRadius = [style[@"cornerRadius"] doubleValue]; view.layer.masksToBounds = YES; }
            if (style[@"borderColor"]) view.layer.borderColor = Color(style[@"borderColor"]).CGColor;
            if (style[@"borderWidth"]) view.layer.borderWidth = [style[@"borderWidth"] doubleValue];
            if (style[@"opacity"]) view.alphaValue = [style[@"opacity"] doubleValue];
            view.needsDisplay = YES;
        }
        for (NSUInteger index = 0; index < decorations.count; index++) {
            NSDictionary *decoration = decorations[index]; NSView *anchor = anchors[index];
            WKWebViewConfiguration *config = [WKWebViewConfiguration new];
            config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
            config.defaultWebpagePreferences.allowsContentJavaScript = NO;
            BDDecoration *view = [[BDDecoration alloc] initWithFrame:NSZeroRect configuration:config];
            view.navigationDelegate = view; view.underPageBackgroundColor = NSColor.clearColor;
            view.translatesAutoresizingMaskIntoConstraints = NO;
            view.identifier = @"beedazzle.native-decoration";
            [session.decorations addObject:view];
            [anchor addSubview:view positioned:NSWindowAbove relativeTo:nil];
            NSLayoutConstraint *edge = [decoration[@"edge"] isEqual:@"top"] ? [view.topAnchor constraintEqualToAnchor:anchor.topAnchor] : [view.bottomAnchor constraintEqualToAnchor:anchor.bottomAnchor];
            [NSLayoutConstraint activateConstraints:@[[view.leadingAnchor constraintEqualToAnchor:anchor.leadingAnchor], [view.trailingAnchor constraintEqualToAnchor:anchor.trailingAnchor], [view.heightAnchor constraintEqualToConstant:[decoration[@"height"] doubleValue]], edge]];
            NSString *html = [@"<!doctype html><meta charset='utf-8'><meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'\"><style>html,body{margin:0;background:transparent;overflow:hidden;pointer-events:none}</style>" stringByAppendingString:decoration[@"html"]];
            [view loadHTMLString:html baseURL:nil];
        }
        [window.contentView layoutSubtreeIfNeeded];
    } @catch (NSException *exception) {
        BDNativeStyleUndo(window); return Fail(@"The app rejected a native style. The original appearance was restored.");
    }
    return @{ @"ok": @YES, @"sameWindow": @YES, @"nativeViewsStyled": @(styles.count), @"decorations": @(decorations.count), @"newWindowsCreated": @0 };
}
