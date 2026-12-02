function wrapLazyBundleSerializer(serializer) {
  return (entryPoint, preModules, graph, options) => {
    const sourceMapUrl = options.sourceMapUrl;
    const splitModules =
      options.dev &&
      options.modulesOnly &&
      !options.runModule &&
      sourceMapUrl &&
      new URL(sourceMapUrl).searchParams.get('workletsLazyModules') === 'true';

    if (serializer) {
      return serializer(entryPoint, preModules, graph, options);
    }

    if (splitModules) {
      options = {
        ...options,
        sourceUrl: withoutLazyModules(options.sourceUrl),
        sourceMapUrl: withoutLazyModules(sourceMapUrl),
      };
    }

    const baseJSBundle = requireMetro(
      'metro/private/DeltaBundler/Serializers/baseJSBundle'
    );
    const bundle = baseJSBundle(entryPoint, preModules, graph, options);
    if (!splitModules) {
      return requireMetro('metro/private/lib/bundleToString')(bundle).code;
    }

    let line = 0;
    const modules = bundle.modules
      .slice()
      .sort(([first], [second]) => first - second)
      .map(([id, code]) => {
        const module = [id, code, line];
        if (code.length > 0) {
          line += code.split('\n').length;
        }
        return module;
      });
    return JSON.stringify({ workletsModules: modules });
  };
}

function withoutLazyModules(url) {
  if (!url) {
    return url;
  }
  const parsed = new URL(url.replace('//&', '?'));
  parsed.searchParams.delete('workletsLazyModules');
  return parsed.toString();
}

function requireMetro(moduleName) {
  const metroConfig = require.resolve('metro-config', {
    paths: [require.resolve('@react-native/metro-config')],
  });
  return require(require.resolve(moduleName, { paths: [metroConfig] })).default;
}

module.exports = { wrapLazyBundleSerializer };
