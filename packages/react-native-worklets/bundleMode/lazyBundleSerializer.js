function wrapLazyBundleSerializer(serializer) {
  return (entryPoint, preModules, graph, options) => {
    const sourceUrl = cleanLazyBundleUrl(options.sourceUrl);
    const sourceMapUrl = cleanLazyBundleUrl(options.sourceMapUrl);
    const splitModules =
      options.dev &&
      options.modulesOnly &&
      !options.runModule &&
      (sourceUrl.requested || sourceMapUrl.requested);

    if (
      sourceUrl.url !== options.sourceUrl ||
      sourceMapUrl.url !== options.sourceMapUrl
    ) {
      options = {
        ...options,
        sourceUrl: sourceUrl.url,
        sourceMapUrl: sourceMapUrl.url,
      };
    }

    if (serializer) {
      return serializer(entryPoint, preModules, graph, options);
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

function cleanLazyBundleUrl(url) {
  if (!url) {
    return { url, requested: false };
  }
  const normalUrl = url.replace('//&', '?');
  const hashIndex = normalUrl.indexOf('#');
  const fragment = hashIndex < 0 ? '' : normalUrl.slice(hashIndex);
  const pathAndQuery =
    hashIndex < 0 ? normalUrl : normalUrl.slice(0, hashIndex);
  const queryIndex = pathAndQuery.indexOf('?');
  if (queryIndex < 0) {
    return { url, requested: false };
  }
  const params = new URLSearchParams(pathAndQuery.slice(queryIndex + 1));
  if (!params.has('workletsLazyModules')) {
    return { url, requested: false };
  }
  const requested = params.getAll('workletsLazyModules').includes('true');
  params.delete('workletsLazyModules');
  const query = params.toString();
  return {
    url:
      pathAndQuery.slice(0, queryIndex) + (query ? `?${query}` : '') + fragment,
    requested,
  };
}

function requireMetro(moduleName) {
  const metroConfig = require.resolve('metro-config', {
    paths: [require.resolve('@react-native/metro-config')],
  });
  return require(require.resolve(moduleName, { paths: [metroConfig] })).default;
}

module.exports = { wrapLazyBundleSerializer };
