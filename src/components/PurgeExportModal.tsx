import { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Input, Modal, TextArea, toast } from '@heroui/react';
import { Copy, Download, Shield } from 'lucide-react';
import type { MemberSummaryDTO } from '../../shared/types';
import { buildPurgeExport } from '../lib/format';

interface PurgeExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  clanName: string;
  clanSlug?: string;
  defaultDays: number;
  members: MemberSummaryDTO[];
  isAdmin: boolean;
}

export function PurgeExportModal({
  isOpen,
  onClose,
  clanName,
  clanSlug,
  defaultDays,
  members,
  isAdmin,
}: PurgeExportModalProps) {
  const [days, setDays] = useState(String(defaultDays));
  const [includeLeft, setIncludeLeft] = useState(true);
  const [includeUnknown, setIncludeUnknown] = useState(true);
  const [excludeProtected, setExcludeProtected] = useState(true);
  const [format, setFormat] = useState<'text' | 'markdown' | 'csv'>('text');

  useEffect(() => {
    setDays(String(defaultDays));
  }, [defaultDays]);

  const result = useMemo(
    () =>
      buildPurgeExport({
        members,
        clanName,
        days: Math.max(1, Number(days) || 1),
        includeLeft,
        includeUnknown,
        isAdmin,
        excludeProtected,
        format,
      }),
    [members, clanName, days, includeLeft, includeUnknown, isAdmin, excludeProtected, format]
  );

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(result.text);
      toast.success(`已复制 ${result.count} 人待清理名单`);
    } catch {
      toast.warning('浏览器阻止自动复制，请手动全选文本框复制');
    }
  }

  function handleDownload() {
    const ext = format === 'csv' ? 'csv' : format === 'markdown' ? 'md' : 'txt';
    const blob = new Blob([result.text], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const filename = clanSlug ? `purge-list-${clanSlug}.${ext}` : `purge-list.${ext}`;
    a.download = filename;
    a.click();
    toast.success(`已下载 ${filename}`);
  }

  return (
    <Modal.Backdrop
      isOpen={isOpen}
      onOpenChange={(open) => !open && onClose()}
      variant="blur"
    >
      <Modal.Container size="lg">
        <Modal.Dialog className="border border-white/12 bg-[#131924]">
          <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Heading className="text-base font-bold text-slate-50">
                导出清人名单（命中 {result.count} 人）
              </Modal.Heading>
            </Modal.Header>

            <Modal.Body className="space-y-3.5">
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
                <div className="flex items-center gap-2">
                  <span>连续未活跃 ≥</span>
                  <Input
                    aria-label="连续未活跃天数"
                    type="text"
                    inputMode="numeric"
                    value={days}
                    onChange={(e) => setDays(e.target.value.replace(/[^\d]/g, ''))}
                    className="font-mono-num w-20 text-center"
                  />
                  <span>天</span>
                </div>

                <Checkbox isSelected={includeLeft} onChange={setIncludeLeft}>
                  <Checkbox.Content className="gap-2 text-xs text-slate-200">
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <span>包含已离队/封禁</span>
                  </Checkbox.Content>
                </Checkbox>

                <Checkbox isSelected={includeUnknown} onChange={setIncludeUnknown}>
                  <Checkbox.Content className="gap-2 text-xs text-slate-200">
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <span>包含无近14天记录</span>
                  </Checkbox.Content>
                </Checkbox>
              </div>

              {isAdmin && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-slate-500/35 bg-white/[0.025] px-3 py-2 text-xs">
                  <Checkbox isSelected={excludeProtected} onChange={setExcludeProtected}>
                    <Checkbox.Content className="gap-2 text-xs text-slate-200">
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      <span className="inline-flex items-center gap-1.5">
                        <Shield className="h-3.5 w-3.5 text-amber-400" />
                        自动跳过内部保护成员（仅管理员可见）
                      </span>
                    </Checkbox.Content>
                  </Checkbox>
                  <span className="font-mono-num text-slate-400">
                    {result.skippedProtected > 0
                      ? `已静默跳过 ${result.skippedProtected} 人`
                      : '未命中保护成员'}
                  </span>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['text', '群公告纯文本'],
                    ['markdown', 'Markdown 表格'],
                    ['csv', 'CSV 表格'],
                  ] as const
                ).map(([k, label]) => (
                  <Button
                    key={k}
                    size="sm"
                    variant={format === k ? 'primary' : 'secondary'}
                    onPress={() => setFormat(k)}
                  >
                    {label}
                  </Button>
                ))}
              </div>

              <TextArea
                value={result.text}
                readOnly
                rows={10}
                className="font-mono-num w-full text-xs leading-relaxed"
                fullWidth
              />
            </Modal.Body>

            <Modal.Footer className="gap-2">
              <Button variant="secondary" size="sm" onPress={handleDownload}>
                <Download className="h-3.5 w-3.5" />
                下载文件
              </Button>
              <Button variant="primary" size="sm" onPress={handleCopy}>
                <Copy className="h-3.5 w-3.5" />
                一键复制名单
              </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
