import React from 'react';
import Layout from '@theme-original/DocItem/Layout';
import { useDocsVersion } from '@docusaurus/plugin-content-docs/client';
import ExperimentalVersionBanner from '@site/src/components/ExperimentalVersionBanner';

const EXPERIMENTAL_VERSIONS = new Set(['1.0']);

export default function LayoutWrapper(props) {
  const { version } = useDocsVersion();
  return (
    <>
      {EXPERIMENTAL_VERSIONS.has(version) && <ExperimentalVersionBanner />}
      <Layout {...props} />
    </>
  );
}
