#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>

static void addRoundedRect(CGContextRef ctx, CGRect rect, CGFloat r) {
  CGPathRef path = CGPathCreateWithRoundedRect(rect, r, r, NULL);
  CGContextAddPath(ctx, path);
  CGPathRelease(path);
}

static void fillLinearGradient(CGContextRef ctx, CGRect rect, CGFloat r,
                               const CGFloat *colors, size_t count,
                               CGPoint start, CGPoint end) {
  CGContextSaveGState(ctx);
  if (r > 0) {
    addRoundedRect(ctx, rect, r);
    CGContextClip(ctx);
  } else {
    CGContextClipToRect(ctx, rect);
  }
  CGColorSpaceRef cs = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  CGGradientRef grad = CGGradientCreateWithColorComponents(cs, colors, NULL, count);
  CGContextDrawLinearGradient(ctx, grad, start, end, 0);
  CGGradientRelease(grad);
  CGColorSpaceRelease(cs);
  CGContextRestoreGState(ctx);
}

static CGImageRef renderIconAtSize(int size) {
  CGColorSpaceRef cs = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  CGContextRef ctx = CGBitmapContextCreate(
      NULL, size, size, 8, (size_t)size * 4, cs,
      kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
  CGContextSetAllowsAntialiasing(ctx, true);
  CGContextSetShouldAntialias(ctx, true);
  CGContextSetInterpolationQuality(ctx, kCGInterpolationHigh);

  // Scale to 1024x1024 design coordinate space (CoreGraphics origin bottom-left)
  CGFloat s = (CGFloat)size / 1024.0;
  CGContextScaleCTM(ctx, s, s);

  // macOS App Icon HIG safe inset: 824x824 centered at (100, 100) in 1024x1024 canvas
  CGRect squircle = CGRectMake(100, 100, 824, 824);
  CGFloat cornerR = 185.4;

  // Tight, Apple-HIG-matched outer drop shadow so its Gaussian tail fades completely
  // to alpha=0 well inside the 100px margin (zero clipping at canvas edges!).
  // NOTE: CGContextSetShadowWithColor offset & blur are in device/default space
  // and are NOT scaled by CGContextScaleCTM, so we must multiply both by `s`.
  CGContextSaveGState(ctx);
  CGColorRef outerShadow = CGColorCreate(cs, (const CGFloat[]){0.0, 0.0, 0.0, 0.24});
  CGContextSetShadowWithColor(ctx, CGSizeMake(0, -10.0 * s), 18.0 * s, outerShadow);
  addRoundedRect(ctx, squircle, cornerR);
  CGContextSetRGBFillColor(ctx, 0.11, 0.13, 0.17, 1.0);
  CGContextFillPath(ctx);
  CGColorRelease(outerShadow);
  CGContextRestoreGState(ctx);

  // Deep Lightroom darkroom charcoal-indigo gradient backdrop
  const CGFloat bgColors[] = {
      0.16, 0.21, 0.29, 1.0,  // Top subtle slate-blue highlight
      0.10, 0.12, 0.16, 1.0,  // Mid charcoal
      0.07, 0.08, 0.10, 1.0   // Bottom deep darkroom
  };
  fillLinearGradient(ctx, squircle, cornerR, bgColors, 3,
                     CGPointMake(512, 924), CGPointMake(512, 100));

  // Subtle metallic top-edge bevel stroke
  CGContextSaveGState(ctx);
  addRoundedRect(ctx, CGRectInset(squircle, 2.5, 2.5), cornerR - 2.5);
  CGContextSetLineWidth(ctx, 5.0);
  CGContextSetRGBStrokeColor(ctx, 0.48, 0.68, 0.96, 0.26);
  CGContextStrokePath(ctx);
  CGContextRestoreGState(ctx);

  // Crisp gallery white mat frame inside
  CGRect matRect = CGRectMake(188, 224, 648, 576);
  CGContextSaveGState(ctx);
  CGColorRef matShadow = CGColorCreate(cs, (const CGFloat[]){0.0, 0.0, 0.0, 0.42});
  CGContextSetShadowWithColor(ctx, CGSizeMake(0, -12.0 * s), 22.0 * s, matShadow);
  addRoundedRect(ctx, matRect, 26);
  CGContextSetRGBFillColor(ctx, 0.955, 0.955, 0.948, 1.0);
  CGContextFillPath(ctx);
  CGColorRelease(matShadow);
  CGContextRestoreGState(ctx);

  // Inner staggered non-guillotine 5-piece pinwheel mosaic!
  // Inner bounds inside white gallery mat: x=[238..786] (W=548), y=[274..750] (H=476)
  // Gap g = 18
  CGFloat x0 = 238, y0 = 274, W = 548, H = 476, g = 18;
  // Carefully balanced non-guillotine staggered proportions:
  // B1 (top-left tall portrait): w=186, h=298  -> y from y0+H-298 to y0+H
  // B4 (bottom-left wide):       w=342, h=160  -> y from y0 to y0+160
  // B2 (top-right wide):         w=344, h=164  -> x from x0+186+18=442, y from y0+H-164
  // B3 (bottom-right tall):      w=188, h=294  -> x from x0+342+18=598, y from y0
  // B5 (center pocket):          x=442, y=y0+160+18=452, w=138, h=116
  CGRect b1 = CGRectMake(x0, y0 + H - 298, 186, 298);
  CGRect b2 = CGRectMake(x0 + 186 + g, y0 + H - 164, W - 186 - g, 164);
  CGRect b4 = CGRectMake(x0, y0, 342, H - 298 - g);
  CGRect b3 = CGRectMake(x0 + 342 + g, y0, W - 342 - g, H - 164 - g);
  CGRect b5 = CGRectMake(x0 + 186 + g, y0 + (H - 298 - g) + g,
                         342 - 186 - g, 298 - 164 - g);

  // B1: Deep night slate + crimson architectural diagonal accent
  const CGFloat b1Cols[] = {0.09, 0.14, 0.18, 1.0, 0.14, 0.21, 0.25, 1.0};
  fillLinearGradient(ctx, b1, 8, b1Cols, 2,
                     CGPointMake(CGRectGetMinX(b1), CGRectGetMaxY(b1)),
                     CGPointMake(CGRectGetMaxX(b1), CGRectGetMinY(b1)));
  CGContextSaveGState(ctx);
  addRoundedRect(ctx, b1, 8);
  CGContextClip(ctx);
  CGContextSetRGBStrokeColor(ctx, 0.90, 0.29, 0.18, 1.0);
  CGContextSetLineWidth(ctx, 22);
  CGContextMoveToPoint(ctx, CGRectGetMaxX(b1) - 18, CGRectGetMaxY(b1) + 10);
  CGContextAddLineToPoint(ctx, CGRectGetMinX(b1) + 52, CGRectGetMinY(b1) + 34);
  CGContextStrokePath(ctx);
  CGContextRestoreGState(ctx);

  // B2: Vibrant twilight blue-hour skyline gradient
  const CGFloat b2Cols[] = {0.11, 0.27, 0.56, 1.0, 0.19, 0.45, 0.78, 1.0};
  fillLinearGradient(ctx, b2, 8, b2Cols, 2,
                     CGPointMake(CGRectGetMinX(b2), CGRectGetMaxY(b2)),
                     CGPointMake(CGRectGetMaxX(b2), CGRectGetMinY(b2)));

  // B3: Midnight indigo + warm golden sunset glow
  const CGFloat b3Cols[] = {0.09, 0.12, 0.22, 1.0, 0.86, 0.48, 0.16, 1.0};
  fillLinearGradient(ctx, b3, 8, b3Cols, 2,
                     CGPointMake(CGRectGetMidX(b3), CGRectGetMaxY(b3)),
                     CGPointMake(CGRectGetMidX(b3), CGRectGetMinY(b3)));

  // B4: Warm architectural sandstone & sage tones
  const CGFloat b4Cols[] = {0.82, 0.78, 0.70, 1.0, 0.62, 0.68, 0.74, 1.0};
  fillLinearGradient(ctx, b4, 8, b4Cols, 2,
                     CGPointMake(CGRectGetMinX(b4), CGRectGetMinY(b4)),
                     CGPointMake(CGRectGetMaxX(b4), CGRectGetMaxY(b4)));

  // B5 (Center pocket): Luminous Lightroom Azure Blue!
  const CGFloat b5Cols[] = {0.15, 0.50, 0.92, 1.0, 0.34, 0.75, 0.98, 1.0};
  fillLinearGradient(ctx, b5, 8, b5Cols, 2,
                     CGPointMake(CGRectGetMinX(b5), CGRectGetMinY(b5)),
                     CGPointMake(CGRectGetMaxX(b5), CGRectGetMaxY(b5)));

  CGImageRef img = CGBitmapContextCreateImage(ctx);
  CGContextRelease(ctx);
  CGColorSpaceRelease(cs);
  return img;
}

static BOOL writePNG(CGImageRef img, NSString *path) {
  NSURL *url = [NSURL fileURLWithPath:path];
  CGImageDestinationRef dest =
      CGImageDestinationCreateWithURL((__bridge CFURLRef)url, CFSTR("public.png"), 1, NULL);
  if (!dest) return NO;
  CGImageDestinationAddImage(dest, img, NULL);
  BOOL ok = CGImageDestinationFinalize(dest);
  CFRelease(dest);
  return ok;
}

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    if (argc < 2) {
      fprintf(stderr, "Usage: generate_icon <output.iconset>\n");
      return 1;
    }
    NSString *outDir = [NSString stringWithUTF8String:argv[1]];
    [[NSFileManager defaultManager] createDirectoryAtPath:outDir
                              withIntermediateDirectories:YES
                                               attributes:nil
                                                    error:nil];
    struct { const char *name; int px; } specs[] = {
      {"icon_16x16.png", 16},
      {"icon_16x16@2x.png", 32},
      {"icon_32x32.png", 32},
      {"icon_32x32@2x.png", 64},
      {"icon_128x128.png", 128},
      {"icon_128x128@2x.png", 256},
      {"icon_256x256.png", 256},
      {"icon_256x256@2x.png", 512},
      {"icon_512x512.png", 512},
      {"icon_512x512@2x.png", 1024},
    };
    for (size_t i = 0; i < sizeof(specs) / sizeof(specs[0]); i++) {
      CGImageRef img = renderIconAtSize(specs[i].px);
      NSString *p = [outDir stringByAppendingPathComponent:
                        [NSString stringWithUTF8String:specs[i].name]];
      if (!writePNG(img, p)) {
        fprintf(stderr, "Failed writing %s\n", specs[i].name);
        CGImageRelease(img);
        return 1;
      }
      CGImageRelease(img);
    }
    printf("Generated AppIcon.iconset successfully.\n");
  }
  return 0;
}
