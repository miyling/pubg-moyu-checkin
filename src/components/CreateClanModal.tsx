import { useState } from 'react';
import {
  Button,
  Checkbox,
  Input,
  Label,
  ListBox,
  Modal,
  Select,
  Tabs,
  toast,
} from '@heroui/react';
import { Plus, ShieldPlus } from 'lucide-react';
import type { ClanListItemDTO } from '../../shared/types';
import { api } from '../api/client';

interface CreateClanModalProps {
  isOpen: boolean;
  defaultShard?: string;
  onClose: () => void;
  onCreated: (clan: ClanListItemDTO) => Promise<void> | void;
}

type CreateMode = 'detect' | 'bind' | 'manual';

const SHARD_OPTIONS = [
  { id: 'steam', label: 'Steam (PC)' },
  { id: 'kakao', label: 'Kakao (PC)' },
  { id: 'psn', label: 'PlayStation' },
  { id: 'xbox', label: 'Xbox' },
];

export function CreateClanModal({
  isOpen,
  defaultShard = 'steam',
  onClose,
  onCreated,
}: CreateClanModalProps) {
  const [mode, setMode] = useState<CreateMode>('detect');
  const [playerName, setPlayerName] = useState('');
  const [pubgClanId, setPubgClanId] = useState('');
  const [clanName, setClanName] = useState('');
  const [clanTag, setClanTag] = useState('');
  const [shard, setShard] = useState(defaultShard);
  const [slug, setSlug] = useState('');
  const [addPlayerToRoster, setAddPlayerToRoster] = useState(true);
  const [busy, setBusy] = useState(false);

  function resetForm() {
    setPlayerName('');
    setPubgClanId('');
    setClanName('');
    setClanTag('');
    setSlug('');
    setShard(defaultShard);
    setAddPlayerToRoster(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;

    if (mode === 'detect' && !playerName.trim()) {
      toast.warning('请输入任意在队成员的 Steam 游戏 ID');
      return;
    }
    if (mode === 'bind' && !pubgClanId.trim()) {
      toast.warning('请填写有效的 PUBG Clan ID');
      return;
    }
    if (mode === 'manual' && !clanName.trim()) {
      toast.warning('请填写战队名称');
      return;
    }

    setBusy(true);
    try {
      const res = await api.createClan({
        mode,
        playerName: mode === 'detect' ? playerName.trim() : undefined,
        clanId: mode === 'bind' ? pubgClanId.trim() : undefined,
        clanName: mode === 'manual' ? clanName.trim() : undefined,
        clanTag: mode === 'manual' ? clanTag.trim() : undefined,
        shard,
        slug: slug.trim() || undefined,
        addPlayerToRoster: mode === 'detect' ? addPlayerToRoster : undefined,
      });

      const tagPrefix = res.clan.clanTag ? `[${res.clan.clanTag}] ` : '';
      if (mode === 'detect' && res.matchedPlayer) {
        toast.success(
          `已新增战队 ${tagPrefix}${res.clan.clanName}${
            res.playerAdded ? `，并已将 ${res.matchedPlayer} 加入监控名单` : ''
          }`
        );
      } else {
        toast.success(`已新增战队 ${tagPrefix}${res.clan.clanName}`);
      }

      resetForm();
      onClose();
      await onCreated(res.clan);
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '新增战队失败');
    } finally {
      setBusy(false);
    }
  }

  const canSubmit =
    !busy &&
    ((mode === 'detect' && Boolean(playerName.trim())) ||
      (mode === 'bind' && Boolean(pubgClanId.trim())) ||
      (mode === 'manual' && Boolean(clanName.trim())));

  return (
    <Modal.Backdrop
      isOpen={isOpen}
      onOpenChange={(open) => !open && !busy && onClose()}
      variant="blur"
    >
      <Modal.Container size="lg">
        <Modal.Dialog className="sm:max-w-[500px] border border-slate-900/10 bg-overlay shadow-2xl dark:border-white/12">
          <Modal.CloseTrigger />
          <form onSubmit={handleSubmit}>
            <Modal.Header className="border-b border-slate-900/[0.08] pb-4 dark:border-white/[0.08]">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-500/15 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300">
                  <ShieldPlus className="h-4.5 w-4.5" />
                </span>
                <div className="min-w-0 space-y-1">
                  <Modal.Heading className="text-base font-bold leading-snug text-slate-900 dark:text-slate-50">
                    新增管理战队
                  </Modal.Heading>
                  <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    新战队拥有独立的成员名单、活跃阈值、动态流与直达分享链接
                  </p>
                </div>
              </div>
            </Modal.Header>

            <Modal.Body className="space-y-5">
              <Tabs
                selectedKey={mode}
                onSelectionChange={(k) => setMode(String(k) as CreateMode)}
              >
                <Tabs.ListContainer className="w-full border border-slate-900/[0.08] bg-slate-900/[0.04] dark:border-white/[0.08] dark:bg-[#0c1017]">
                  <Tabs.List className="grid w-full grid-cols-3 bg-transparent p-1">
                    <Tabs.Tab id="detect" className="py-2 text-xs">
                      成员 ID 识别
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="bind" className="py-2 text-xs">
                      Clan ID 绑定
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="manual" className="py-2 text-xs">
                      手动新建
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>

                <Tabs.Panel id="detect" className="mt-4 space-y-3.5 p-0">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-slate-700 dark:text-slate-200">
                      任意一位在队成员的游戏 ID（推荐）
                    </Label>
                    <Input
                      value={playerName}
                      onChange={(e) => setPlayerName(e.target.value)}
                      placeholder="区分大小写，自动查询并拉取战队名称与等级"
                      fullWidth
                      autoFocus
                    />
                  </div>

                  <Checkbox
                    isSelected={addPlayerToRoster}
                    onChange={setAddPlayerToRoster}
                  >
                    <Checkbox.Content className="gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      <span>同时将该玩家加入新战队的监控名单</span>
                    </Checkbox.Content>
                  </Checkbox>
                </Tabs.Panel>

                <Tabs.Panel id="bind" className="mt-4 space-y-3.5 p-0">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-slate-700 dark:text-slate-200">
                      PUBG 官方 Clan ID
                    </Label>
                    <Input
                      value={pubgClanId}
                      onChange={(e) => setPubgClanId(e.target.value)}
                      placeholder="clan.xxxxxxxxxxxxxxxxxxxxxxxx"
                      className="font-mono-num"
                      fullWidth
                    />
                  </div>
                </Tabs.Panel>

                <Tabs.Panel id="manual" className="mt-4 space-y-3.5 p-0">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label className="text-xs font-medium text-slate-700 dark:text-slate-200">战队名称</Label>
                      <Input
                        value={clanName}
                        onChange={(e) => setClanName(e.target.value)}
                        placeholder="如：摸鱼二队"
                        fullWidth
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs font-medium text-slate-700 dark:text-slate-200">战队标签（可选）</Label>
                      <Input
                        value={clanTag}
                        onChange={(e) => setClanTag(e.target.value)}
                        placeholder="如：MY2"
                        fullWidth
                      />
                    </div>
                  </div>
                  <p className="text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                    先创建空战队后，随时可在后台补绑官方 Clan ID 或直接导入成员。
                  </p>
                </Tabs.Panel>
              </Tabs>

              {/* Shared optional platform & shareable URL slug */}
              <div className="grid grid-cols-1 gap-4 border-t border-slate-900/[0.08] pt-5 dark:border-white/[0.08] sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-500 dark:text-slate-400">游戏平台分片</Label>
                  <Select
                    aria-label="游戏平台分片"
                    value={shard}
                    onChange={(v) => v && setShard(String(v))}
                    fullWidth
                  >
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        {SHARD_OPTIONS.map((opt) => (
                          <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
                            {opt.label}
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-500 dark:text-slate-400">链接标识（可选，默认自动生成）</Label>
                  <Input
                    value={slug}
                    onChange={(e) =>
                      setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))
                    }
                    placeholder="如：team2 → /?clan=team2"
                    className="font-mono-num"
                    fullWidth
                  />
                </div>
              </div>
            </Modal.Body>

            <Modal.Footer className="border-t border-slate-900/[0.08] pt-4 dark:border-white/[0.08]">
              <Button variant="secondary" size="sm" onPress={onClose} isDisabled={busy}>
                取消
              </Button>
              <Button type="submit" variant="primary" size="sm" isDisabled={!canSubmit}>
                <Plus className="h-3.5 w-3.5" />
                {busy ? '正在创建…' : '创建并切换至此战队'}
              </Button>
            </Modal.Footer>
          </form>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
