#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

// ============================================================================
// Helpers: Color, MIME, JSON, EXIF-oriented Image Loading
// ============================================================================

static NSString *mimeTypeForExtension(NSString *ext) {
  NSString *e = ext.lowercaseString;
  if ([e isEqualToString:@"html"]) return @"text/html; charset=utf-8";
  if ([e isEqualToString:@"css"]) return @"text/css; charset=utf-8";
  if ([e isEqualToString:@"js"] || [e isEqualToString:@"mjs"])
    return @"application/javascript; charset=utf-8";
  if ([e isEqualToString:@"json"]) return @"application/json; charset=utf-8";
  if ([e isEqualToString:@"svg"]) return @"image/svg+xml";
  if ([e isEqualToString:@"png"]) return @"image/png";
  if ([e isEqualToString:@"jpg"] || [e isEqualToString:@"jpeg"]) return @"image/jpeg";
  if ([e isEqualToString:@"webp"]) return @"image/webp";
  if ([e isEqualToString:@"heic"]) return @"image/heic";
  return @"application/octet-stream";
}

static BOOL parseHexColor(NSString *hex, CGFloat *outR, CGFloat *outG, CGFloat *outB) {
  NSString *s = [hex stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if ([s hasPrefix:@"#"]) s = [s substringFromIndex:1];
  if (s.length != 6) {
    *outR = 1.0; *outG = 1.0; *outB = 1.0;
    return NO;
  }
  unsigned int rgb = 0;
  NSScanner *scanner = [NSScanner scannerWithString:s];
  if (![scanner scanHexInt:&rgb]) {
    *outR = 1.0; *outG = 1.0; *outB = 1.0;
    return NO;
  }
  *outR = ((rgb >> 16) & 0xFF) / 255.0;
  *outG = ((rgb >> 8) & 0xFF) / 255.0;
  *outB = (rgb & 0xFF) / 255.0;
  return YES;
}

static BOOL isImageURL(NSURL *url) {
  if (!url.isFileURL) return NO;
  NSNumber *isDir = nil;
  [url getResourceValue:&isDir forKey:NSURLIsDirectoryKey error:nil];
  if (isDir.boolValue) return NO;

  UTType *type = nil;
  [url getResourceValue:&type forKey:NSURLContentTypeKey error:nil];
  if (type && [type conformsToType:UTTypeImage]) return YES;

  NSSet *exts = [NSSet setWithArray:@[
    @"jpg", @"jpeg", @"png", @"webp", @"heic", @"heif", @"tif", @"tiff",
    @"bmp", @"gif", @"avif", @"dng", @"arw", @"nef", @"cr2", @"cr3", @"raf"
  ]];
  return [exts containsObject:url.pathExtension.lowercaseString];
}

static BOOL readOrientedDimensions(NSURL *url, NSInteger *outW, NSInteger *outH) {
  CGImageSourceRef src = CGImageSourceCreateWithURL((__bridge CFURLRef)url, NULL);
  if (!src) return NO;
  CFDictionaryRef propsRef = CGImageSourceCopyPropertiesAtIndex(src, 0, NULL);
  CFRelease(src);
  if (!propsRef) return NO;

  NSDictionary *props = (__bridge_transfer NSDictionary *)propsRef;
  NSNumber *pw = props[(__bridge NSString *)kCGImagePropertyPixelWidth];
  NSNumber *ph = props[(__bridge NSString *)kCGImagePropertyPixelHeight];
  if (!pw || !ph || pw.integerValue <= 0 || ph.integerValue <= 0) return NO;

  NSInteger w = pw.integerValue;
  NSInteger h = ph.integerValue;

  NSNumber *orient = props[(__bridge NSString *)kCGImagePropertyOrientation];
  if (!orient) {
    NSDictionary *tiff = props[(__bridge NSString *)kCGImagePropertyTIFFDictionary];
    orient = tiff[(__bridge NSString *)kCGImagePropertyTIFFOrientation];
  }
  NSInteger o = orient ? orient.integerValue : 1;
  // Orientations 5..8 rotate by 90 or 270 degrees -> swap width and height
  if (o >= 5 && o <= 8) {
    NSInteger tmp = w; w = h; h = tmp;
  }
  *outW = w;
  *outH = h;
  return YES;
}

static CGImageRef createOrientedCGImage(NSURL *url, NSInteger maxPixelSize) {
  CGImageSourceRef src = CGImageSourceCreateWithURL((__bridge CFURLRef)url, NULL);
  if (!src) return NULL;

  NSInteger origW = 0, origH = 0;
  NSInteger effectiveMax = maxPixelSize;
  if (readOrientedDimensions(url, &origW, &origH)) {
    NSInteger origMax = MAX(origW, origH);
    if (effectiveMax <= 0 || effectiveMax > origMax) {
      effectiveMax = origMax;
    }
  }

  NSMutableDictionary *opts = [@{
    (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways : @YES,
    (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform : @YES,
    (__bridge NSString *)kCGImageSourceShouldCacheImmediately : @YES,
  } mutableCopy];
  if (effectiveMax > 0) {
    opts[(__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize] = @(effectiveMax);
  }

  CGImageRef img = CGImageSourceCreateThumbnailAtIndex(src, 0, (__bridge CFDictionaryRef)opts);
  if (!img) {
    img = CGImageSourceCreateImageAtIndex(src, 0, NULL);
  }
  CFRelease(src);
  return img;
}

static NSData *encodeCGImageToJPEG(CGImageRef img, CGFloat quality) {
  NSMutableData *data = [NSMutableData data];
  CGImageDestinationRef dest = CGImageDestinationCreateWithData(
      (__bridge CFMutableDataRef)data, CFSTR("public.jpeg"), 1, NULL);
  if (!dest) return nil;
  NSDictionary *opts = @{
    (__bridge NSString *)kCGImageDestinationLossyCompressionQuality : @(quality)
  };
  CGImageDestinationAddImage(dest, img, (__bridge CFDictionaryRef)opts);
  BOOL ok = CGImageDestinationFinalize(dest);
  CFRelease(dest);
  return ok ? data : nil;
}

static NSString *toJSONString(id obj) {
  NSData *data = [NSJSONSerialization dataWithJSONObject:obj options:0 error:nil];
  if (!data) return @"null";
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

// ============================================================================
// PhotoStore: Manages Local Disk Photo URLs + Cached Previews/Thumbnails
// ============================================================================

@interface PhotoEntry : NSObject
@property (nonatomic, copy) NSString *nativeId;
@property (nonatomic, strong) NSURL *fileURL;
@property (nonatomic, copy) NSString *name;
@property (nonatomic, assign) NSInteger width;
@property (nonatomic, assign) NSInteger height;
@property (nonatomic, assign) BOOL isTemporary;
@property (nonatomic, strong) NSData *previewData;
@property (nonatomic, strong) NSData *thumbData;
@end

@implementation PhotoEntry
@end

@interface PhotoStore : NSObject
- (NSDictionary *)registerFileURL:(NSURL *)url;
- (BOOL)registerInlinePhotoWithId:(NSString *)nativeId name:(NSString *)name base64:(NSString *)b64;
- (PhotoEntry *)entryForId:(NSString *)nativeId;
- (NSData *)jpegDataForId:(NSString *)nativeId isThumb:(BOOL)isThumb;
- (void)removeId:(NSString *)nativeId;
- (void)clearAll;
- (void)cleanupTempDir;
@end

@implementation PhotoStore {
  NSLock *_lock;
  NSMutableDictionary<NSString *, PhotoEntry *> *_entries;
  NSUInteger _seq;
  NSURL *_tempDir;
}

- (instancetype)init {
  if ((self = [super init])) {
    _lock = [[NSLock alloc] init];
    _entries = [NSMutableDictionary dictionary];
    _seq = 1;
    NSString *base = [NSTemporaryDirectory() stringByAppendingPathComponent:@"PhotoWallStudioTemp"];
    _tempDir = [NSURL fileURLWithPath:base isDirectory:YES];
    [[NSFileManager defaultManager] createDirectoryAtURL:_tempDir
                             withIntermediateDirectories:YES
                                              attributes:nil
                                                   error:nil];
  }
  return self;
}

- (NSDictionary *)registerFileURL:(NSURL *)url {
  if (!isImageURL(url)) return nil;
  NSInteger w = 0, h = 0;
  if (!readOrientedDimensions(url, &w, &h)) return nil;

  [_lock lock];
  NSString *nativeId = [NSString stringWithFormat:@"disk_%lu_%u", (unsigned long)_seq++, arc4random_uniform(100000)];
  PhotoEntry *entry = [[PhotoEntry alloc] init];
  entry.nativeId = nativeId;
  entry.fileURL = url;
  entry.name = url.lastPathComponent ?: @"Photo.jpg";
  entry.width = w;
  entry.height = h;
  entry.isTemporary = NO;
  _entries[nativeId] = entry;
  [_lock unlock];

  return @{
    @"nativeId" : nativeId,
    @"name" : entry.name,
    @"width" : @(w),
    @"height" : @(h),
    @"previewUrl" : [NSString stringWithFormat:@"photowall://photo/%@/preview", nativeId],
    @"thumbUrl" : [NSString stringWithFormat:@"photowall://photo/%@/thumb", nativeId],
  };
}

- (BOOL)registerInlinePhotoWithId:(NSString *)nativeId name:(NSString *)name base64:(NSString *)b64 {
  if (!nativeId.length || !b64.length) return NO;
  NSData *raw = [[NSData alloc] initWithBase64EncodedString:b64 options:NSDataBase64DecodingIgnoreUnknownCharacters];
  if (!raw.length) return NO;

  NSString *safeName = [NSString stringWithFormat:@"%@.jpg", nativeId];
  NSURL *destURL = [_tempDir URLByAppendingPathComponent:safeName];
  if (![raw writeToURL:destURL atomically:YES]) return NO;

  NSInteger w = 0, h = 0;
  if (!readOrientedDimensions(destURL, &w, &h)) {
    [[NSFileManager defaultManager] removeItemAtURL:destURL error:nil];
    return NO;
  }

  [_lock lock];
  PhotoEntry *entry = [[PhotoEntry alloc] init];
  entry.nativeId = nativeId;
  entry.fileURL = destURL;
  entry.name = name ?: @"Sample.jpg";
  entry.width = w;
  entry.height = h;
  entry.isTemporary = YES;
  _entries[nativeId] = entry;
  [_lock unlock];
  return YES;
}

- (PhotoEntry *)entryForId:(NSString *)nativeId {
  [_lock lock];
  PhotoEntry *e = _entries[nativeId];
  [_lock unlock];
  return e;
}

- (NSData *)jpegDataForId:(NSString *)nativeId isThumb:(BOOL)isThumb {
  PhotoEntry *entry = [self entryForId:nativeId];
  if (!entry) return nil;

  [_lock lock];
  NSData *cached = isThumb ? entry.thumbData : entry.previewData;
  [_lock unlock];
  if (cached) return cached;

  NSData *generated = nil;
  @autoreleasepool {
    CGImageRef img = createOrientedCGImage(entry.fileURL, isThumb ? 220 : 1600);
    if (img) {
      generated = encodeCGImageToJPEG(img, isThumb ? 0.82 : 0.88);
      CGImageRelease(img);
    }
  }
  if (!generated) return nil;

  [_lock lock];
  if (isThumb) entry.thumbData = generated;
  else entry.previewData = generated;
  [_lock unlock];
  return generated;
}

- (void)removeId:(NSString *)nativeId {
  [_lock lock];
  PhotoEntry *e = _entries[nativeId];
  [_entries removeObjectForKey:nativeId];
  [_lock unlock];
  if (e.isTemporary && e.fileURL) {
    [[NSFileManager defaultManager] removeItemAtURL:e.fileURL error:nil];
  }
}

- (void)clearAll {
  [_lock lock];
  NSArray<PhotoEntry *> *all = _entries.allValues;
  [_entries removeAllObjects];
  [_lock unlock];
  for (PhotoEntry *e in all) {
    if (e.isTemporary && e.fileURL) {
      [[NSFileManager defaultManager] removeItemAtURL:e.fileURL error:nil];
    }
  }
}

- (void)cleanupTempDir {
  [self clearAll];
  [[NSFileManager defaultManager] removeItemAtURL:_tempDir error:nil];
}

@end

// ============================================================================
// WKURLSchemeHandler: Serves Bundled Web App + Local Photo Previews
// ============================================================================

@interface PhotoWallSchemeHandler : NSObject <WKURLSchemeHandler>
- (instancetype)initWithWebRoot:(NSURL *)webRoot photoStore:(PhotoStore *)store;
@end

@implementation PhotoWallSchemeHandler {
  NSURL *_webRoot;
  PhotoStore *_store;
  NSLock *_taskLock;
  NSMutableSet<NSValue *> *_activeTasks;
  dispatch_queue_t _workQueue;
}

- (instancetype)initWithWebRoot:(NSURL *)webRoot photoStore:(PhotoStore *)store {
  if ((self = [super init])) {
    _webRoot = webRoot.URLByStandardizingPath;
    _store = store;
    _taskLock = [[NSLock alloc] init];
    _activeTasks = [NSMutableSet set];
    _workQueue = dispatch_queue_create("com.photowall.scheme", DISPATCH_QUEUE_CONCURRENT);
  }
  return self;
}

- (BOOL)isTaskActive:(id<WKURLSchemeTask>)task {
  [_taskLock lock];
  BOOL active = [_activeTasks containsObject:[NSValue valueWithNonretainedObject:task]];
  [_taskLock unlock];
  return active;
}

- (void)markTaskFinished:(id<WKURLSchemeTask>)task {
  [_taskLock lock];
  [_activeTasks removeObject:[NSValue valueWithNonretainedObject:task]];
  [_taskLock unlock];
}

- (void)respondTask:(id<WKURLSchemeTask>)task url:(NSURL *)url status:(NSInteger)status mime:(NSString *)mime data:(NSData *)data {
  dispatch_async(dispatch_get_main_queue(), ^{
    if (![self isTaskActive:task]) return;
    NSDictionary *headers = @{
      @"Content-Type" : mime ?: @"application/octet-stream",
      @"Content-Length" : [NSString stringWithFormat:@"%lu", (unsigned long)data.length],
      @"Cache-Control" : @"no-cache",
      @"Access-Control-Allow-Origin" : @"*",
    };
    NSHTTPURLResponse *resp = [[NSHTTPURLResponse alloc] initWithURL:url
                                                          statusCode:status
                                                         HTTPVersion:@"HTTP/1.1"
                                                        headerFields:headers];
    [task didReceiveResponse:resp];
    if (data.length > 0) {
      [task didReceiveData:data];
    }
    [task didFinish];
    [self markTaskFinished:task];
  });
}

- (void)webView:(WKWebView *)webView startURLSchemeTask:(id<WKURLSchemeTask>)urlSchemeTask {
  NSURL *url = urlSchemeTask.request.URL;
  [_taskLock lock];
  [_activeTasks addObject:[NSValue valueWithNonretainedObject:urlSchemeTask]];
  [_taskLock unlock];

  NSString *host = url.host;
  if ([host isEqualToString:@"app"]) {
    NSString *relPath = url.path;
    if (!relPath.length || [relPath isEqualToString:@"/"]) relPath = @"/index.html";
    if ([relPath hasPrefix:@"/"]) relPath = [relPath substringFromIndex:1];

    NSURL *fileURL = [[_webRoot URLByAppendingPathComponent:relPath] URLByStandardizingPath];
    if (![fileURL.path hasPrefix:_webRoot.path]) {
      [self respondTask:urlSchemeTask url:url status:403 mime:@"text/plain" data:[@"Forbidden" dataUsingEncoding:NSUTF8StringEncoding]];
      return;
    }

    NSData *data = [NSData dataWithContentsOfURL:fileURL];
    if (!data) {
      [self respondTask:urlSchemeTask url:url status:404 mime:@"text/plain" data:[@"Not Found" dataUsingEncoding:NSUTF8StringEncoding]];
      return;
    }
    [self respondTask:urlSchemeTask url:url status:200 mime:mimeTypeForExtension(fileURL.pathExtension) data:data];
    return;
  }

  if ([host isEqualToString:@"photo"]) {
    NSArray<NSString *> *parts = url.pathComponents;
    // Expected: ["/", "<nativeId>", "preview"|"thumb"]
    if (parts.count < 3) {
      [self respondTask:urlSchemeTask url:url status:404 mime:@"text/plain" data:[NSData data]];
      return;
    }
    NSString *nativeId = parts[1];
    BOOL isThumb = [parts[2] isEqualToString:@"thumb"];
    dispatch_async(_workQueue, ^{
      if (![self isTaskActive:urlSchemeTask]) return;
      NSData *jpeg = [self->_store jpegDataForId:nativeId isThumb:isThumb];
      if (!jpeg) {
        [self respondTask:urlSchemeTask url:url status:404 mime:@"text/plain" data:[NSData data]];
      } else {
        [self respondTask:urlSchemeTask url:url status:200 mime:@"image/jpeg" data:jpeg];
      }
    });
    return;
  }

  [self respondTask:urlSchemeTask url:url status:404 mime:@"text/plain" data:[NSData data]];
}

- (void)webView:(WKWebView *)webView stopURLSchemeTask:(id<WKURLSchemeTask>)urlSchemeTask {
  [self markTaskFinished:urlSchemeTask];
}

@end

// ============================================================================
// Native CoreGraphics + ImageIO 100 MP Exporter
// ============================================================================

@interface NativeExporter : NSObject
- (instancetype)initWithPhotoStore:(PhotoStore *)store;
- (void)cancelJob:(NSInteger)jobId;
- (BOOL)renderSynchronouslyToURL:(NSURL *)destURL
                           width:(NSInteger)width
                          height:(NSInteger)height
                 backgroundColor:(NSString *)bgHex
                  cornerRadiusPx:(CGFloat)cornerRadius
                          format:(NSString *)format
                         quality:(CGFloat)quality
                           items:(NSArray<NSDictionary *> *)items
                           jobId:(NSInteger)jobId
                      onProgress:(void (^)(NSString *stage, NSInteger percent, NSString *message))progressBlock
                           error:(NSError **)outError;
@end

@implementation NativeExporter {
  PhotoStore *_store;
  NSLock *_cancelLock;
  NSMutableSet<NSNumber *> *_cancelledJobs;
}

- (instancetype)initWithPhotoStore:(PhotoStore *)store {
  if ((self = [super init])) {
    _store = store;
    _cancelLock = [[NSLock alloc] init];
    _cancelledJobs = [NSMutableSet set];
  }
  return self;
}

- (void)cancelJob:(NSInteger)jobId {
  [_cancelLock lock];
  [_cancelledJobs addObject:@(jobId)];
  [_cancelLock unlock];
}

- (BOOL)isJobCancelled:(NSInteger)jobId {
  [_cancelLock lock];
  BOOL c = [_cancelledJobs containsObject:@(jobId)];
  [_cancelLock unlock];
  return c;
}

- (BOOL)renderSynchronouslyToURL:(NSURL *)destURL
                           width:(NSInteger)width
                          height:(NSInteger)height
                 backgroundColor:(NSString *)bgHex
                  cornerRadiusPx:(CGFloat)cornerRadius
                          format:(NSString *)format
                         quality:(CGFloat)quality
                           items:(NSArray<NSDictionary *> *)items
                           jobId:(NSInteger)jobId
                      onProgress:(void (^)(NSString *stage, NSInteger percent, NSString *message))progressBlock
                           error:(NSError **)outError {
  if (width < 1 || height < 1 || (int64_t)width * (int64_t)height > 100000000LL) {
    if (outError) {
      *outError = [NSError errorWithDomain:@"PhotoWall" code:1
                                  userInfo:@{NSLocalizedDescriptionKey : @"目标分辨率超出 1 亿像素限制"}];
    }
    return NO;
  }

  double mp = ((double)width * (double)height) / 1000000.0;
  if (progressBlock) {
    progressBlock(@"init", 5, [NSString stringWithFormat:@"正在创建原生 64 位画布 (%ld × %ld px · %.2f MP)...", (long)width, (long)height, mp]);
  }

  CGColorSpaceRef cs = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  size_t bytesPerRow = (size_t)width * 4;
  CGContextRef ctx = CGBitmapContextCreate(
      NULL, (size_t)width, (size_t)height, 8, bytesPerRow, cs,
      kCGImageAlphaNoneSkipLast | kCGBitmapByteOrder32Big);
  if (!ctx) {
    CGColorSpaceRelease(cs);
    if (outError) {
      *outError = [NSError errorWithDomain:@"PhotoWall" code:2
                                  userInfo:@{NSLocalizedDescriptionKey : @"无法分配目标分辨率画布内存"}];
    }
    return NO;
  }

  // Fill background color in sRGB
  CGFloat r = 1, g = 1, b = 1;
  parseHexColor(bgHex, &r, &g, &b);
  CGFloat comps[4] = {r, g, b, 1.0};
  CGColorRef bgColor = CGColorCreate(cs, comps);
  CGContextSetFillColorWithColor(ctx, bgColor);
  CGContextFillRect(ctx, CGRectMake(0, 0, width, height));
  CGColorRelease(bgColor);

  CGContextSetInterpolationQuality(ctx, kCGInterpolationHigh);
  CGContextSetAllowsAntialiasing(ctx, true);
  CGContextSetShouldAntialias(ctx, true);

  if (progressBlock) {
    progressBlock(@"background", 10, @"画布背景与外边框已就绪");
  }

  NSUInteger total = items.count;
  for (NSUInteger i = 0; i < total; i++) {
    if ([self isJobCancelled:jobId]) {
      CGContextRelease(ctx);
      CGColorSpaceRelease(cs);
      if (outError) {
        *outError = [NSError errorWithDomain:@"PhotoWall" code:999 userInfo:@{NSLocalizedDescriptionKey : @"CANCELLED"}];
      }
      return NO;
    }

    NSDictionary *item = items[i];
    NSString *nativeId = item[@"nativeId"];
    NSString *name = item[@"name"] ?: @"照片";
    CGFloat x = [item[@"x"] doubleValue];
    CGFloat y = [item[@"y"] doubleValue];
    CGFloat w = [item[@"w"] doubleValue];
    CGFloat h = [item[@"h"] doubleValue];

    NSInteger pctStart = 10 + (NSInteger)(((double)i / (double)MAX(total, 1)) * 65.0);
    if (progressBlock) {
      progressBlock(@"render", pctStart, [NSString stringWithFormat:@"正在渲染第 %lu/%lu 张：%@", (unsigned long)(i + 1), (unsigned long)total, name]);
    }

    PhotoEntry *entry = [_store entryForId:nativeId];
    if (!entry) continue;

    @autoreleasepool {
      // Decode at full original size (or smartly capped if source is astronomically larger than draw box)
      NSInteger drawMax = (NSInteger)ceil(fmax(w, h) * 1.15);
      NSInteger decodeCap = MAX(drawMax, 4096);
      CGImageRef photoImg = createOrientedCGImage(entry.fileURL, decodeCap);
      if (photoImg) {
        // Flip Y from web top-left to CoreGraphics bottom-left (keeps photo upright!)
        CGRect dstRect = CGRectMake(x, (CGFloat)height - (y + h), w, h);
        CGContextSaveGState(ctx);
        if (cornerRadius > 0.5) {
          CGFloat rad = fmin(cornerRadius, fmin(w / 2.0, h / 2.0));
          CGPathRef clipPath = CGPathCreateWithRoundedRect(dstRect, rad, rad, NULL);
          CGContextAddPath(ctx, clipPath);
          CGContextClip(ctx);
          CGPathRelease(clipPath);
        }
        CGContextDrawImage(ctx, dstRect, photoImg);
        CGContextRestoreGState(ctx);
        CGImageRelease(photoImg);
      }
    }

    NSInteger pctDone = 10 + (NSInteger)(((double)(i + 1) / (double)MAX(total, 1)) * 65.0);
    if (progressBlock) {
      progressBlock(@"render", pctDone, [NSString stringWithFormat:@"已完成渲染 %lu/%lu 张照片", (unsigned long)(i + 1), (unsigned long)total]);
    }
  }

  if ([self isJobCancelled:jobId]) {
    CGContextRelease(ctx);
    CGColorSpaceRelease(cs);
    if (outError) {
      *outError = [NSError errorWithDomain:@"PhotoWall" code:999 userInfo:@{NSLocalizedDescriptionKey : @"CANCELLED"}];
    }
    return NO;
  }

  NSString *fmtLower = (format ?: @"jpeg").lowercaseString;
  CFStringRef destUTI = CFSTR("public.jpeg");
  NSString *fmtLabel = @"JPEG";
  BOOL isLossy = YES;
  if ([fmtLower isEqualToString:@"png"]) {
    destUTI = CFSTR("public.png");
    fmtLabel = @"PNG";
    isLossy = NO;
  } else if ([fmtLower isEqualToString:@"heic"]) {
    destUTI = CFSTR("public.heic");
    fmtLabel = @"HEIC";
    isLossy = YES;
  }

  if (progressBlock) {
    NSString *msg = isLossy
        ? [NSString stringWithFormat:@"正在使用 ImageIO 硬件编码 %@ (质量 %ld%%, %.2f MP)...", fmtLabel, (long)llround(quality * 100.0), mp]
        : [NSString stringWithFormat:@"正在无损编码 %@ (%.2f MP)...", fmtLabel, mp];
    progressBlock(@"encode", 82, msg);
  }

  CGImageRef finalImg = CGBitmapContextCreateImage(ctx);
  CGContextRelease(ctx);
  CGColorSpaceRelease(cs);

  if (!finalImg) {
    if (outError) {
      *outError = [NSError errorWithDomain:@"PhotoWall" code:3 userInfo:@{NSLocalizedDescriptionKey : @"生成输出图像失败"}];
    }
    return NO;
  }

  CGImageDestinationRef dest = CGImageDestinationCreateWithURL(
      (__bridge CFURLRef)destURL, destUTI, 1, NULL);
  if (!dest) {
    CGImageRelease(finalImg);
    if (outError) {
      *outError = [NSError errorWithDomain:@"PhotoWall" code:4 userInfo:@{NSLocalizedDescriptionKey : @"无法创建目标导出文件"}];
    }
    return NO;
  }

  NSMutableDictionary *writeOpts = [NSMutableDictionary dictionary];
  if (isLossy) {
    writeOpts[(__bridge NSString *)kCGImageDestinationLossyCompressionQuality] = @(MAX(0.1, MIN(1.0, quality)));
  }
  CGImageDestinationAddImage(dest, finalImg, (__bridge CFDictionaryRef)writeOpts);
  BOOL ok = CGImageDestinationFinalize(dest);
  CFRelease(dest);
  CGImageRelease(finalImg);

  if (!ok) {
    if (outError) {
      *outError = [NSError errorWithDomain:@"PhotoWall" code:5 userInfo:@{NSLocalizedDescriptionKey : @"图像写入磁盘失败"}];
    }
    return NO;
  }

  return YES;
}

@end

// ============================================================================
// DragAcceptingWebView: Accepts Finder Image Drops While Preserving HTML5 DnD
// ============================================================================

@interface DragAcceptingWebView : WKWebView
@property (nonatomic, copy) void (^onExternalDropHover)(BOOL active);
@property (nonatomic, copy) void (^onExternalImageURLs)(NSArray<NSURL *> *urls);
@end

@implementation DragAcceptingWebView

- (NSArray<NSURL *> *)externalImageURLsFrom:(id<NSDraggingInfo>)sender {
  // Ignore internal HTML5 drags originating from within our own WebView!
  if (sender.draggingSource != nil) return nil;
  NSPasteboard *pb = sender.draggingPasteboard;
  NSArray *urls = [pb readObjectsForClasses:@[[NSURL class]]
                                    options:@{NSPasteboardURLReadingFileURLsOnlyKey : @YES}];
  if (!urls.count) return nil;
  NSMutableArray<NSURL *> *images = [NSMutableArray array];
  for (NSURL *u in urls) {
    if (isImageURL(u)) [images addObject:u];
  }
  return images.count ? images : nil;
}

- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender {
  if ([self externalImageURLsFrom:sender].count > 0) {
    if (self.onExternalDropHover) self.onExternalDropHover(YES);
    return NSDragOperationCopy;
  }
  return [super draggingEntered:sender];
}

- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)sender {
  if ([self externalImageURLsFrom:sender].count > 0) {
    return NSDragOperationCopy;
  }
  return [super draggingUpdated:sender];
}

- (void)draggingExited:(id<NSDraggingInfo>)sender {
  if (self.onExternalDropHover) self.onExternalDropHover(NO);
  [super draggingExited:sender];
}

- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender {
  NSArray<NSURL *> *imgs = [self externalImageURLsFrom:sender];
  if (imgs.count > 0) {
    if (self.onExternalDropHover) self.onExternalDropHover(NO);
    if (self.onExternalImageURLs) self.onExternalImageURLs(imgs);
    return YES;
  }
  return [super performDragOperation:sender];
}

@end

// ============================================================================
// Main Application Delegate
// ============================================================================

@interface AppDelegate : NSObject <NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate>
@end

@implementation AppDelegate {
  NSWindow *_window;
  DragAcceptingWebView *_webView;
  PhotoStore *_photoStore;
  NativeExporter *_exporter;
  PhotoWallSchemeHandler *_schemeHandler;
  NSMutableArray<NSURL *> *_pendingOpenURLs;
  BOOL _pageLoaded;
}

- (instancetype)init {
  if ((self = [super init])) {
    _photoStore = [[PhotoStore alloc] init];
    _exporter = [[NativeExporter alloc] initWithPhotoStore:_photoStore];
    _pendingOpenURLs = [NSMutableArray array];
    _pageLoaded = NO;
  }
  return self;
}

- (void)setupMenus {
  NSMenu *mainMenu = [[NSMenu alloc] init];

  // App Menu
  NSMenuItem *appMenuItem = [[NSMenuItem alloc] init];
  NSMenu *appMenu = [[NSMenu alloc] initWithTitle:@"PhotoWall Studio"];
  [appMenu addItemWithTitle:@"关于 PhotoWall Studio" action:@selector(orderFrontStandardAboutPanel:) keyEquivalent:@""];
  [appMenu addItem:[NSMenuItem separatorItem]];
  [appMenu addItemWithTitle:@"隐藏 PhotoWall Studio" action:@selector(hide:) keyEquivalent:@"h"];
  NSMenuItem *hideOthers = [appMenu addItemWithTitle:@"隐藏其他" action:@selector(hideOtherApplications:) keyEquivalent:@"h"];
  hideOthers.keyEquivalentModifierMask = NSEventModifierFlagOption | NSEventModifierFlagCommand;
  [appMenu addItemWithTitle:@"显示全部" action:@selector(unhideAllApplications:) keyEquivalent:@""];
  [appMenu addItem:[NSMenuItem separatorItem]];
  [appMenu addItemWithTitle:@"退出 PhotoWall Studio" action:@selector(terminate:) keyEquivalent:@"q"];
  appMenuItem.submenu = appMenu;
  [mainMenu addItem:appMenuItem];

  // File Menu
  NSMenuItem *fileMenuItem = [[NSMenuItem alloc] init];
  NSMenu *fileMenu = [[NSMenu alloc] initWithTitle:@"文件"];
  NSMenuItem *importItem = [[NSMenuItem alloc] initWithTitle:@"导入照片..." action:@selector(menuImportPhotos:) keyEquivalent:@"o"];
  importItem.target = self;
  [fileMenu addItem:importItem];

  NSMenuItem *sampleItem = [[NSMenuItem alloc] initWithTitle:@"加载 6 张示例照片" action:@selector(menuLoadSamples:) keyEquivalent:@""];
  sampleItem.target = self;
  [fileMenu addItem:sampleItem];

  [fileMenu addItem:[NSMenuItem separatorItem]];

  NSMenuItem *exportItem = [[NSMenuItem alloc] initWithTitle:@"导出照片墙..." action:@selector(menuExportPhotoWall:) keyEquivalent:@"e"];
  exportItem.target = self;
  [fileMenu addItem:exportItem];

  [fileMenu addItem:[NSMenuItem separatorItem]];
  [fileMenu addItemWithTitle:@"关闭窗口" action:@selector(performClose:) keyEquivalent:@"w"];
  fileMenuItem.submenu = fileMenu;
  [mainMenu addItem:fileMenuItem];

  // Edit Menu (enables Cmd+C/V/X/A/Z in text inputs inside WKWebView!)
  NSMenuItem *editMenuItem = [[NSMenuItem alloc] init];
  NSMenu *editMenu = [[NSMenu alloc] initWithTitle:@"编辑"];
  [editMenu addItemWithTitle:@"撤销" action:@selector(undo:) keyEquivalent:@"z"];
  [editMenu addItemWithTitle:@"重做" action:@selector(redo:) keyEquivalent:@"Z"];
  [editMenu addItem:[NSMenuItem separatorItem]];
  [editMenu addItemWithTitle:@"剪切" action:@selector(cut:) keyEquivalent:@"x"];
  [editMenu addItemWithTitle:@"拷贝" action:@selector(copy:) keyEquivalent:@"c"];
  [editMenu addItemWithTitle:@"粘贴" action:@selector(paste:) keyEquivalent:@"v"];
  [editMenu addItemWithTitle:@"全选" action:@selector(selectAll:) keyEquivalent:@"a"];
  editMenuItem.submenu = editMenu;
  [mainMenu addItem:editMenuItem];

  // View Menu
  NSMenuItem *viewMenuItem = [[NSMenuItem alloc] init];
  NSMenu *viewMenu = [[NSMenu alloc] initWithTitle:@"视图"];
  NSMenuItem *zoomIn = [[NSMenuItem alloc] initWithTitle:@"放大画布" action:@selector(menuZoomIn:) keyEquivalent:@"="];
  zoomIn.target = self;
  [viewMenu addItem:zoomIn];
  NSMenuItem *zoomOut = [[NSMenuItem alloc] initWithTitle:@"缩小画布" action:@selector(menuZoomOut:) keyEquivalent:@"-"];
  zoomOut.target = self;
  [viewMenu addItem:zoomOut];
  NSMenuItem *zoomFit = [[NSMenuItem alloc] initWithTitle:@"适应画布" action:@selector(menuZoomFit:) keyEquivalent:@"0"];
  zoomFit.target = self;
  [viewMenu addItem:zoomFit];
  viewMenuItem.submenu = viewMenu;
  [mainMenu addItem:viewMenuItem];

  // Window Menu
  NSMenuItem *winMenuItem = [[NSMenuItem alloc] init];
  NSMenu *winMenu = [[NSMenu alloc] initWithTitle:@"窗口"];
  [winMenu addItemWithTitle:@"最小化" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
  [winMenu addItemWithTitle:@"缩放" action:@selector(performZoom:) keyEquivalent:@""];
  winMenuItem.submenu = winMenu;
  [mainMenu addItem:winMenuItem];

  NSApp.mainMenu = mainMenu;
}

- (void)evalJS:(NSString *)js {
  dispatch_async(dispatch_get_main_queue(), ^{
    [self->_webView evaluateJavaScript:js completionHandler:nil];
  });
}

- (void)menuImportPhotos:(id)sender { [self evalJS:@"window.__onNativeMenuAction?.('import')"]; }
- (void)menuLoadSamples:(id)sender { [self evalJS:@"window.__onNativeMenuAction?.('samples')"]; }
- (void)menuExportPhotoWall:(id)sender { [self evalJS:@"window.__onNativeMenuAction?.('export')"]; }
- (void)menuZoomIn:(id)sender { [self evalJS:@"window.__onNativeMenuAction?.('zoomIn')"]; }
- (void)menuZoomOut:(id)sender { [self evalJS:@"window.__onNativeMenuAction?.('zoomOut')"]; }
- (void)menuZoomFit:(id)sender { [self evalJS:@"window.__onNativeMenuAction?.('zoomFit')"]; }

- (void)importImageURLs:(NSArray<NSURL *> *)urls {
  if (!urls.count) return;
  if (!_pageLoaded) {
    [_pendingOpenURLs addObjectsFromArray:urls];
    return;
  }
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    NSMutableArray<NSDictionary *> *metas = [NSMutableArray array];
    for (NSURL *url in urls) {
      NSDictionary *meta = [self->_photoStore registerFileURL:url];
      if (meta) [metas addObject:meta];
    }
    if (metas.count > 0) {
      NSString *json = toJSONString(metas);
      [self evalJS:[NSString stringWithFormat:@"window.__onNativePhotosAdded?.(%@)", json]];
    }
  });
}

- (void)openNativeFilePanel {
  NSOpenPanel *panel = [NSOpenPanel openPanel];
  panel.title = @"选择照片导入 PhotoWall Studio";
  panel.prompt = @"导入";
  panel.allowsMultipleSelection = YES;
  panel.canChooseDirectories = NO;
  panel.canChooseFiles = YES;
  panel.allowedContentTypes = @[UTTypeImage];

  [panel beginSheetModalForWindow:_window completionHandler:^(NSModalResponse result) {
    if (result == NSModalResponseOK && panel.URLs.count > 0) {
      [self importImageURLs:panel.URLs];
    }
  }];
}

- (void)handleExportRequest:(NSDictionary *)body {
  NSInteger jobId = [body[@"jobId"] integerValue];
  NSString *suggestedName = body[@"suggestedName"] ?: @"PhotoWall.jpg";
  NSInteger width = [body[@"width"] integerValue];
  NSInteger height = [body[@"height"] integerValue];
  NSString *bgHex = body[@"backgroundColor"] ?: @"#FFFFFF";
  CGFloat cornerRadius = [body[@"cornerRadiusPx"] doubleValue];
  NSString *formatRaw = [body[@"format"] isKindOfClass:[NSString class]] ? body[@"format"] : @"jpeg";
  NSString *format = formatRaw.lowercaseString;
  CGFloat quality = [body[@"quality"] doubleValue];
  NSArray<NSDictionary *> *items = body[@"items"] ?: @[];

  NSSavePanel *panel = [NSSavePanel savePanel];
  panel.title = @"导出高分辨率照片墙";
  panel.prompt = @"导出";
  panel.canCreateDirectories = YES;
  panel.nameFieldStringValue = suggestedName;
  if ([format isEqualToString:@"png"]) {
    panel.allowedContentTypes = @[UTTypePNG];
  } else if ([format isEqualToString:@"heic"]) {
    panel.allowedContentTypes = @[UTTypeHEIC];
  } else {
    panel.allowedContentTypes = @[UTTypeJPEG];
  }

  [panel beginSheetModalForWindow:_window completionHandler:^(NSModalResponse result) {
    if (result != NSModalResponseOK || !panel.URL) {
      NSDictionary *evt = @{@"jobId" : @(jobId), @"type" : @"cancelled"};
      [self evalJS:[NSString stringWithFormat:@"window.__onNativeExportEvent?.(%@)", toJSONString(evt)]];
      return;
    }

    NSURL *destURL = panel.URL;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSError *err = nil;
      BOOL ok = [self->_exporter renderSynchronouslyToURL:destURL
                                                    width:width
                                                   height:height
                                          backgroundColor:bgHex
                                           cornerRadiusPx:cornerRadius
                                                   format:format
                                                  quality:quality
                                                    items:items
                                                    jobId:jobId
                                               onProgress:^(NSString *stage, NSInteger pct, NSString *msg) {
        NSDictionary *evt = @{
          @"jobId" : @(jobId),
          @"type" : @"progress",
          @"stage" : stage,
          @"percent" : @(pct),
          @"message" : msg,
        };
        [self evalJS:[NSString stringWithFormat:@"window.__onNativeExportEvent?.(%@)", toJSONString(evt)]];
      }
                                                    error:&err];

      if (!ok) {
        BOOL isCancel = [err.localizedDescription isEqualToString:@"CANCELLED"];
        NSDictionary *evt = isCancel
            ? @{@"jobId" : @(jobId), @"type" : @"cancelled"}
            : @{@"jobId" : @(jobId), @"type" : @"error", @"message" : err.localizedDescription ?: @"导出失败"};
        [self evalJS:[NSString stringWithFormat:@"window.__onNativeExportEvent?.(%@)", toJSONString(evt)]];
        return;
      }

      NSDictionary *attrs = [[NSFileManager defaultManager] attributesOfItemAtPath:destURL.path error:nil];
      NSNumber *fileSize = attrs[NSFileSize] ?: @0;
      NSDictionary *evt = @{
        @"jobId" : @(jobId),
        @"type" : @"done",
        @"filePath" : destURL.path,
        @"fileSize" : fileSize,
      };
      [self evalJS:[NSString stringWithFormat:@"window.__onNativeExportEvent?.(%@)", toJSONString(evt)]];
    });
  }];
}

#pragma mark - WKScriptMessageHandler

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
  if (![message.body isKindOfClass:[NSDictionary class]]) return;
  NSDictionary *body = (NSDictionary *)message.body;
  NSString *action = body[@"action"];

  if ([action isEqualToString:@"openFiles"]) {
    [self openNativeFilePanel];
  } else if ([action isEqualToString:@"registerInlinePhoto"]) {
    NSString *nativeId = body[@"nativeId"];
    NSString *name = body[@"name"];
    NSString *base64 = body[@"base64"];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      [self->_photoStore registerInlinePhotoWithId:nativeId name:name base64:base64];
    });
  } else if ([action isEqualToString:@"removePhoto"]) {
    [_photoStore removeId:body[@"nativeId"]];
  } else if ([action isEqualToString:@"clearPhotos"]) {
    [_photoStore clearAll];
  } else if ([action isEqualToString:@"exportPhotoWall"]) {
    [self handleExportRequest:body];
  } else if ([action isEqualToString:@"cancelExport"]) {
    [_exporter cancelJob:[body[@"jobId"] integerValue]];
  } else if ([action isEqualToString:@"revealInFinder"]) {
    NSString *path = body[@"filePath"];
    if (path.length) {
      [[NSWorkspace sharedWorkspace] activateFileViewerSelectingURLs:@[[NSURL fileURLWithPath:path]]];
    }
  }
}

#pragma mark - WKNavigationDelegate

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
  _pageLoaded = YES;
  if (_pendingOpenURLs.count > 0) {
    NSArray<NSURL *> *urls = [_pendingOpenURLs copy];
    [_pendingOpenURLs removeAllObjects];
    [self importImageURLs:urls];
  }
}

#pragma mark - NSApplicationDelegate

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
  NSApp.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
  [self setupMenus];

  NSURL *webRoot = [[NSBundle mainBundle].resourceURL URLByAppendingPathComponent:@"web"];
  _schemeHandler = [[PhotoWallSchemeHandler alloc] initWithWebRoot:webRoot photoStore:_photoStore];

  WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];
  [config setURLSchemeHandler:_schemeHandler forURLScheme:@"photowall"];

  WKUserContentController *ucc = [[WKUserContentController alloc] init];
  [ucc addScriptMessageHandler:self name:@"nativeApp"];
  WKUserScript *nativeFlag = [[WKUserScript alloc]
      initWithSource:@"window.__PHOTOWALL_NATIVE__ = true;"
       injectionTime:WKUserScriptInjectionTimeAtDocumentStart
    forMainFrameOnly:YES];
  [ucc addUserScript:nativeFlag];
  config.userContentController = ucc;

  NSRect frame = NSMakeRect(0, 0, 1380, 860);
  NSWindowStyleMask style = NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                            NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable;
  _window = [[NSWindow alloc] initWithContentRect:frame
                                        styleMask:style
                                          backing:NSBackingStoreBuffered
                                            defer:NO];
  _window.title = @"PhotoWall Studio";
  _window.minSize = NSMakeSize(1024, 680);
  _window.backgroundColor = [NSColor colorWithSRGBRed:0.08 green:0.08 blue:0.08 alpha:1.0];
  _window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
  [_window center];

  _webView = [[DragAcceptingWebView alloc] initWithFrame:_window.contentView.bounds configuration:config];
  _webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  _webView.navigationDelegate = self;
  [_webView setValue:@NO forKey:@"drawsBackground"];

  NSMutableArray *dragTypes = [NSMutableArray arrayWithArray:_webView.registeredDraggedTypes];
  if (![dragTypes containsObject:NSPasteboardTypeFileURL]) {
    [dragTypes addObject:NSPasteboardTypeFileURL];
  }
  [_webView registerForDraggedTypes:dragTypes];

  __weak AppDelegate *weakSelf = self;
  _webView.onExternalDropHover = ^(BOOL active) {
    [weakSelf evalJS:[NSString stringWithFormat:@"window.__onNativeDropHover?.(%@)", active ? @"true" : @"false"]];
  };
  _webView.onExternalImageURLs = ^(NSArray<NSURL *> *urls) {
    [weakSelf importImageURLs:urls];
  };

  _window.contentView = _webView;
  [_window makeKeyAndOrderFront:nil];
  [NSApp activateIgnoringOtherApps:YES];

  NSURL *indexURL = [NSURL URLWithString:@"photowall://app/index.html"];
  [_webView loadRequest:[NSURLRequest requestWithURL:indexURL]];
}

- (void)application:(NSApplication *)application openURLs:(NSArray<NSURL *> *)urls {
  [self importImageURLs:urls];
}

- (BOOL)applicationShouldHandleReopen:(NSApplication *)sender hasVisibleWindows:(BOOL)flag {
  if (!flag) {
    [_window makeKeyAndOrderFront:nil];
  }
  return YES;
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender {
  return YES;
}

- (void)applicationWillTerminate:(NSNotification *)notification {
  [_photoStore cleanupTempDir];
}

@end

// ============================================================================
// Self-Test Mode (verifies native 100 MP CoreGraphics + ImageIO pipeline)
// ============================================================================

static int runSelfTest100MP(void) {
  PhotoStore *store = [[PhotoStore alloc] init];
  NativeExporter *exporter = [[NativeExporter alloc] initWithPhotoStore:store];

  // Create a crisp synthetic test photo JPEG on disk
  CGColorSpaceRef cs = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  CGContextRef srcCtx = CGBitmapContextCreate(NULL, 1200, 900, 8, 1200 * 4, cs,
                                              kCGImageAlphaNoneSkipLast | kCGBitmapByteOrder32Big);
  CGContextSetRGBFillColor(srcCtx, 0.16, 0.48, 0.88, 1.0);
  CGContextFillRect(srcCtx, CGRectMake(0, 0, 1200, 900));
  CGImageRef srcImg = CGBitmapContextCreateImage(srcCtx);
  NSData *srcJpeg = encodeCGImageToJPEG(srcImg, 0.92);
  CGImageRelease(srcImg);
  CGContextRelease(srcCtx);
  CGColorSpaceRelease(cs);

  NSURL *srcURL = [NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:@"pw_selftest_src.jpg"]];
  [srcJpeg writeToURL:srcURL atomically:YES];
  NSDictionary *meta = [store registerFileURL:srcURL];
  if (!meta) {
    fprintf(stderr, "SELF_TEST_FAIL: registerFileURL failed\n");
    return 1;
  }

  // Export at 100 MP (11547 x 8660 = 99,997,020 px)
  NSURL *outURL = [NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:@"pw_selftest_100mp.jpg"]];
  NSArray *items = @[
    @{@"nativeId" : meta[@"nativeId"], @"name" : @"test1.jpg", @"x" : @600, @"y" : @600, @"w" : @5000, @"h" : @3750},
    @{@"nativeId" : meta[@"nativeId"], @"name" : @"test2.jpg", @"x" : @5800, @"y" : @600, @"w" : @5147, @"h" : @3860},
    @{@"nativeId" : meta[@"nativeId"], @"name" : @"test3.jpg", @"x" : @600, @"y" : @4550, @"w" : @10347, @"h" : @3510},
  ];

  CFAbsoluteTime t0 = CFAbsoluteTimeGetCurrent();
  NSError *err = nil;
  BOOL ok = [exporter renderSynchronouslyToURL:outURL
                                         width:11547
                                        height:8660
                               backgroundColor:@"#EBEBEB"
                                cornerRadiusPx:0
                                        format:@"jpeg"
                                       quality:0.90
                                         items:items
                                         jobId:1
                                    onProgress:nil
                                         error:&err];
  double elapsed = CFAbsoluteTimeGetCurrent() - t0;

  if (!ok) {
    fprintf(stderr, "SELF_TEST_FAIL: %s\n", err.localizedDescription.UTF8String);
    return 1;
  }

  NSInteger outW = 0, outH = 0;
  readOrientedDimensions(outURL, &outW, &outH);
  NSDictionary *attrs = [[NSFileManager defaultManager] attributesOfItemAtPath:outURL.path error:nil];
  unsigned long long size = [attrs[NSFileSize] unsignedLongLongValue];

  [[NSFileManager defaultManager] removeItemAtURL:srcURL error:nil];
  [[NSFileManager defaultManager] removeItemAtURL:outURL error:nil];
  [store cleanupTempDir];

  if (outW != 11547 || outH != 8660 || size == 0) {
    fprintf(stderr, "SELF_TEST_FAIL: unexpected dims %ldx%ld size=%llu\n", (long)outW, (long)outH, size);
    return 1;
  }

  printf("SELF_TEST_OK dims=%ldx%ld mp=%.2f size=%llu bytes elapsed=%.2fs\n",
         (long)outW, (long)outH, ((double)outW * (double)outH) / 1000000.0, size, elapsed);
  return 0;
}

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    for (int i = 1; i < argc; i++) {
      if (strcmp(argv[i], "--self-test") == 0) {
        return runSelfTest100MP();
      }
    }
    NSApplication *app = [NSApplication sharedApplication];
    [app setActivationPolicy:NSApplicationActivationPolicyRegular];
    AppDelegate *delegate = [[AppDelegate alloc] init];
    app.delegate = delegate;
    [app run];
  }
  return 0;
}
