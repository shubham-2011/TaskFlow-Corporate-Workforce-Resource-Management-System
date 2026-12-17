import { Link } from 'react-router-dom';
import InventoryProcurementPanel from '../components/InventoryProcurementPanel';
import PageHeader from '../components/PageHeader';
import { useWorkspace } from '../components/AppLayout';

export default function InventoryPage() {
  const { workspaceId, workspace, workspaceLoading, workspaces } = useWorkspace();

  return (
    <div className="resource-page inventory-page">
      <div className="account-content">
        <PageHeader
          eyebrow="WORKPLACE OPERATIONS"
          title="Inventory & procurement"
          description="Track authorized asset inventory, software licence allocation, maintenance, and purchase orders using the workspace's existing operations."
          breadcrumbs={[
            { label: workspace?.name ?? 'Workspace', to: '/dashboard' },
            { label: 'Inventory & procurement' },
          ]}
          actions={<Link className="secondary-button" to="/resources">Resource requests</Link>}
        />
        {workspaceLoading ? (
          <p className="empty-state">Loading workspace…</p>
        ) : !workspaceId || workspaces.length === 0 ? (
          <p className="empty-state">Join a workspace to view inventory and procurement information.</p>
        ) : (
          <InventoryProcurementPanel workspaceId={workspaceId} role={workspace?.role} />
        )}
      </div>
    </div>
  );
}
