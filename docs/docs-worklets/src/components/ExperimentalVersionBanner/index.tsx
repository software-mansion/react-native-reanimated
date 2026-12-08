import Link from '@docusaurus/Link';
import {
  useActivePlugin,
  useDocsPreferredVersion,
  useDocsVersion,
  useDocVersionSuggestions,
} from '@docusaurus/plugin-content-docs/client';
import { ThemeClassNames } from '@docusaurus/theme-common';
import clsx from 'clsx';

export default function ExperimentalVersionBanner() {
  const versionMetadata = useDocsVersion();
  const { pluginId } = useActivePlugin({ failfast: true });
  const { savePreferredVersionName } = useDocsPreferredVersion(pluginId);
  const { latestDocSuggestion, latestVersionSuggestion } =
    useDocVersionSuggestions(pluginId);
  const latestPath =
    latestDocSuggestion?.path ??
    latestVersionSuggestion.docs.find(
      (doc) => doc.id === latestVersionSuggestion.mainDocId
    )?.path;

  return (
    <div
      className={clsx(
        ThemeClassNames.docs.docVersionBanner,
        'alert alert--warning margin-bottom--md'
      )}
      role="alert">
      <div>
        This is the documentation for <b>{versionMetadata.label}</b>, an
        experimental version of React Native Worklets. Its APIs can still
        change, and some pages hold AI-generated placeholder content for the
        time being.
      </div>
      {latestPath && (
        <div className="margin-top--md">
          For the stable release, see the{' '}
          <b>
            <Link
              to={latestPath}
              onClick={() =>
                savePreferredVersionName(latestVersionSuggestion.name)
              }>
              latest version
            </Link>
          </b>{' '}
          ({latestVersionSuggestion.label}).
        </div>
      )}
    </div>
  );
}
