#import <worklets/apple/ScriptLoader.h>

namespace worklets {
namespace {

class NSDataScript : public JSBigString {
 public:
  explicit NSDataScript(NSData *data) : data_(data), size_([data length]) {}

  bool isAscii() const override
  {
    return false;
  }

  const char *c_str() const override
  {
    return static_cast<const char *>(data_.bytes);
  }

  size_t size() const override
  {
    return size_;
  }

 private:
  NSData *data_;
  size_t size_;
};

NSData *loadScriptFromFile(NSURL *url)
{
  NSError *error;
  NSData *data = [NSData dataWithContentsOfFile:url.path options:NSDataReadingMappedIfSafe error:&error];

  if (data == nil) [[unlikely]] {
    NSString *errorMsg = [NSString stringWithFormat:@"[Worklets] Failed to load worklets bundle from file %@: %@",
                                                    url.path,
                                                    error.localizedDescription];
    NSLog(@"%@", errorMsg);
    throw std::runtime_error([errorMsg UTF8String]);
  }

  return data;
}

NSData *loadDownloadedScript(NSURL *url, NSURL *downloadedBundleFileURL)
{
  if (downloadedBundleFileURL == nil) [[unlikely]] {
    NSString *errorMsg = [NSString
        stringWithFormat:
            @"[Worklets] React Native didn't provide the file of the JavaScript bundle that it downloaded from %@. See `https://docs.swmansion.com/react-native-worklets/docs/guides/troubleshooting#downloaded-bundle-file-not-found` for more details.",
            url];
    NSLog(@"%@", errorMsg);
    throw std::runtime_error([errorMsg UTF8String]);
  }

  return loadScriptFromFile(downloadedBundleFileURL);
}

} // namespace

std::shared_ptr<const ScriptBuffer> getScript(NSURL *url, NSURL *downloadedBundleFileURL)
{
  if (url == nil) [[unlikely]] {
    NSString *errorMsg =
        @"[Worklets] No script URL provided. Make sure the packager is running or you have embedded a "
        @"JS bundle in your application bundle.";
    NSLog(@"%@", errorMsg);
    throw std::runtime_error([errorMsg UTF8String]);
  }

  NSData *data = url.isFileURL ? loadScriptFromFile(url) : loadDownloadedScript(url, downloadedBundleFileURL);
  return std::make_shared<const ScriptBuffer>(std::make_shared<const NSDataScript>(data));
}

} // namespace worklets
