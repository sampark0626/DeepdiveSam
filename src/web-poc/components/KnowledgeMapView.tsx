import { GitBranch } from 'lucide-react';
import type { KnowledgeNode } from '../../agent-core/index.ts';

interface KnowledgeMapViewProps {
  nodes: KnowledgeNode[];
  onBranchFromNode: (nodeLabel: string) => void;
}

export function KnowledgeMapView({
  nodes,
  onBranchFromNode,
}: KnowledgeMapViewProps) {
  if (nodes.length === 0) {
    return (
      <div className="empty-state">
        탐구를 시작하면 호기심 가지가 이곳에 실시간으로 쌓입니다.
      </div>
    );
  }

  return (
    <div className="map-list">
      <div>
        <h2 className="section-title">호기심 가지치기 맵</h2>
        <p className="section-sub">
          대화가 휘발되지 않고 개념 노드로 쌓입니다. 어느 지점에서든 새 가지를 뻗을 수 있습니다.
        </p>
      </div>

      {nodes.map((node) => (
        <div key={node.id} className="map-node-item">
          <div>
            <p className="map-node-title">{node.label}</p>
            <p className="map-node-summary">{node.summary}</p>
          </div>
          <button
            type="button"
            className="text-action-btn"
            onClick={() => onBranchFromNode(`"${node.label}"에서 더 깊게 파고들기`)}
          >
            <GitBranch size={14} aria-hidden="true" />
            <span>가지 뻗기</span>
          </button>
        </div>
      ))}
    </div>
  );
}
