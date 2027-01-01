'use client';

import { useState, useEffect, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { apiUrl } from '@/lib/api-url';
import { EnvTreeNavigation, type SelectedNode } from '@/components/env/EnvTreeNavigation';
import { EnvVariableEditor } from '@/components/env/EnvVariableEditor';
import { AGENT_IDS, AgentProfileSection } from '@/components/settings/AgentProfileSection';
import { RepositoryManagement } from '@/components/settings/RepositoryManagement';
import { RemoveRepositorySection } from '@/components/settings/RemoveRepositorySection';
import { VoiceInputGuide } from '@/components/settings/VoiceInputGuide';
import { ClaudeTuiSection } from '@/components/settings/ClaudeTuiSection';
import { NotificationSection } from '@/components/settings/NotificationSection';
import { OpenCodeSection } from '@/components/settings/OpenCodeSection';
import { VersionInfo } from '@/components/settings/VersionInfo';
import { UpdateIndicator } from '@/components/UpdateIndicator';
import { Button } from '@/components/ui/button';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useAgentAvailability } from '@/hooks/useAgentAvailability';

export default function SettingsPage() {
  const router = useRouter();

  useDocumentTitle('settings');
  // CLI が未導入のエージェントもプロファイル設定を出し、無効化して導入を促す
  const agents = useAgentAvailability();

  // Initialize selectedNode from localStorage or default to Global
  const getInitialNode = (): SelectedNode => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('tsunagi:env-selected-node');
      if (saved) {
        try {
          return JSON.parse(saved) as SelectedNode;
        } catch (e) {
          console.error('Failed to parse selected node:', e);
        }
      }
    }
    return {
      scope: 'global',
      label: 'Global',
    };
  };

  const [selectedNode, setSelectedNode] = useState<SelectedNode | null>(null);
  const [treeRefreshKey, setTreeRefreshKey] = useState(0);
  // 開いた元の画面に戻る（/settings?from=/orgs/<org>）
  const from = useSyncExternalStore(
    () => () => {},
    () => new URLSearchParams(window.location.search).get('from'),
    () => null
  );
  const returnPath = from && /^\/(orgs|spaces)(\/|$)/.test(from) ? from : '/orgs';

  // Initialize on mount (one-time initialization from localStorage)
  useEffect(() => {
    fetch(apiUrl('/api/onboarding/status'))
      .then((r) => r.json())
      .then((data) => {
        // オンボーディング未完了なら、エージェントのログインを行う Global を開く
        if (!data.data?.completed) {
          setSelectedNode({ scope: 'global', label: 'Global' });
        } else {
          setSelectedNode(getInitialNode());
        }
      })
      .catch((error) => {
        console.error('Failed to fetch onboarding status:', error);
        setSelectedNode(getInitialNode());
      });
  }, []);

  // 選択ノードを localStorage に保存
  useEffect(() => {
    if (selectedNode) {
      localStorage.setItem('tsunagi:env-selected-node', JSON.stringify(selectedNode));
    }
  }, [selectedNode]);

  const handleNodeSelect = (node: SelectedNode) => {
    setSelectedNode(node);
  };

  const handleRepoDeleted = () => {
    setSelectedNode({ scope: 'global', label: 'Global' });
    setTreeRefreshKey((prev) => prev + 1);
  };

  return (
    <div className="h-screen flex flex-col bg-background">
      {/* Header */}
      <div className="sticky top-0 z-50 p-4 border-b border-border bg-card">
        <div className="flex items-center justify-between">
          <Button
            variant="ghost"
            onClick={() => router.push(returnPath)}
            className="text-primary font-medium hover:bg-primary/10 hover:text-foreground"
          >
            <ArrowLeft className="w-4 h-4" />
            Back
          </Button>

          <h1 className="text-xl font-bold text-foreground absolute left-1/2 -translate-x-1/2">
            Settings
          </h1>

          <UpdateIndicator />
        </div>
      </div>

      {/* Split Layout */}
      <div className="flex-1 flex min-h-0">
        {/* Left Panel: Tree Navigation */}
        <div className="w-64 border-r border-border bg-card flex flex-col">
          <div className="flex-1 min-h-0">
            <EnvTreeNavigation
              selectedNode={selectedNode}
              onNodeSelect={handleNodeSelect}
              refreshKey={treeRefreshKey}
            />
          </div>
          <VersionInfo />
        </div>

        {/* Right Panel: Editor */}
        <div className="flex-1 bg-card p-4 overflow-y-auto">
          {selectedNode ? (
            <div className="space-y-6">
              {/* エージェントのプロファイル。Global ではプロファイルの追加・ログインも行う。
                  会社ごとに選べるのは Orgs で動く Claude だけで、repo ごとには選べない */}
              {AGENT_IDS.filter(
                (agent) =>
                  selectedNode.scope === 'global' ||
                  (selectedNode.scope === 'owner' && agent === 'claude')
              ).map((agent) => (
                <AgentProfileSection
                  key={agent}
                  agent={agent}
                  availability={agents?.find((a) => a.agent === agent)}
                  selectedNode={selectedNode}
                />
              ))}

              {/* OpenCode（ローカルLLM）の導入状況 (Global scope only) */}
              {selectedNode.scope === 'global' && (
                <OpenCodeSection availability={agents?.find((a) => a.agent === 'opencode')} />
              )}

              {/* デスクトップ通知 (Global scope only。設定はブラウザごと) */}
              {selectedNode.scope === 'global' && <NotificationSection />}

              {/* Claude Code の画面描画 (Global scope only) */}
              {selectedNode.scope === 'global' && <ClaudeTuiSection />}

              {/* Environment Variables Section */}
              <EnvVariableEditor selectedNode={selectedNode} />

              {/* Repository Management (Global scope only) */}
              {selectedNode.scope === 'global' && (
                <div className="space-y-3">
                  <h2 className="text-sm font-semibold text-foreground">Repositories</h2>
                  <RepositoryManagement />
                </div>
              )}

              {/* 音声入力の案内 (Global scope only) */}
              {selectedNode.scope === 'global' && <VoiceInputGuide />}

              {/* Remove Repository (Repo scope only) */}
              {selectedNode.scope === 'repo' && selectedNode.owner && selectedNode.repo && (
                <RemoveRepositorySection
                  owner={selectedNode.owner}
                  repo={selectedNode.repo}
                  onDeleted={handleRepoDeleted}
                />
              )}
            </div>
          ) : (
            <div className="h-full flex items-center justify-center text-muted-foreground text-sm">
              Select a node from the left panel
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
