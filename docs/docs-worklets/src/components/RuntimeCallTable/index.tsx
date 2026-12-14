import Link from '@docusaurus/Link';
import { useActiveVersion } from '@docusaurus/plugin-content-docs/client';

import { useMainRuntimeName } from '@site/src/mainRuntimeName';

import styles from './styles.module.css';

interface RuntimeCallTableProps {
  calls: {
    rnRuntime: boolean;
    uiRuntime: boolean;
    workerRuntime: boolean;
  };
}

function renderCellValue(value: boolean) {
  const label = value ? 'Supported' : 'Not supported';
  const symbol = value ? '✅' : '❌';

  return (
    <span role="img" aria-label={label}>
      {symbol}
    </span>
  );
}

export function RuntimeCallTable({ calls }: RuntimeCallTableProps) {
  const versionPath = useActiveVersion(undefined)?.path ?? '/docs';
  const mainRuntimeName = useMainRuntimeName();

  return (
    <div className={styles.container}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">{mainRuntimeName} Runtime</th>
            <th scope="col">UI Runtime</th>
            <th scope="col">Worker Runtime</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{renderCellValue(calls.rnRuntime)}</td>
            <td>{renderCellValue(calls.uiRuntime)}</td>
            <td>{renderCellValue(calls.workerRuntime)}</td>
          </tr>
        </tbody>
      </table>
      <p className={styles.hint}>
        <Link to={`${versionPath}/guides/call-tables`}>What does it mean?</Link>
      </p>
    </div>
  );
}

export default RuntimeCallTable;
