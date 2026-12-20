import { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Input, Modal, TextArea, toast } from '@heroui/react';
import { Copy, Download, FileText, Shield, UserMinus } from 'lucide-react';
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

const DAY_PRESETS = [7, 10, 14, 30] as const;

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

  const numericDays = Math.max(1, Number(days) || 1);

  const result = useMemo(
    () =>
      buildPurgeExport({
        members,
        clanName,
        days: numericDays,
        includeLeft,
        includeUnknown,
        isAdmin,
        excludeProtected,
        format,
      }),
    [members, clanName, numericDays, includeLeft, includeUnknown, isAdmin, excludeProtected, format]
  );

  if (!isAdmin) return null;

  const ext = format === 'csv' ? 'csv' : format === 'markdown' ? 'md' : 'txt';
  const filename = clanSlug ? `purge-list-${clanSlug}.${ext}` : `purge-list.${ext}`;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(result.text);
      toast.success(`已复制 ${result.count} 人待清理名单`);
    } catch {
      toast.warning('浏览器阻止自动复制，请手动全选文本框复制');
    }
  }

  function handleDownload() {
    const blob = new Blob([result.text], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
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
        <Modal.Dialog className="sm:max-w-[580px] border border-white/12 bg-[#131924]">
          <Modal.CloseTrigger />

          <Modal.Header className="pb-3">
            <div className="flex items-start gap-3 pr-8">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-rose-400/25 bg-rose-500/12 text-rose-300">
                <UserMinus className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Modal.Heading className="text-base font-bold text-slate-50">
                    导出清人名单
                  </Modal.Heading>
                  <span
                    className={`font-mono-num inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                      result.count > 0
                        ? 'border-rose-400/30 bg-rose-500/15 text-rose-200'
                        : 'border-emerald-400/30 bg-emerald-500/12 text-emerald-300'
                    }`}
                  >
                    命中 {result.count} 人
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-slate-400">
                  {clanName} · 仅管理员可见并导出
                </p>
              </div>
            </div>
          </Modal.Header>

          <Modal.Body className="space-y-3">
            {/* Filter Conditions Card */}
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3 space-y-3">
              {/* Row 1: Threshold Input + Quick Presets */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 text-xs text-slate-200">
                  <span className="font-medium text-slate-300">连续未活跃 ≥</span>
                  <Input
                    aria-label="连续未活跃天数"
                    type="text"
                    inputMode="numeric"
                    value={days}
                    onChange={(e) => setDays(e.target.value.replace(/[^\d]/g, ''))}
                    className="font-mono-num h-8 w-16 text-center text-sm font-bold"
                  />
                  <span className="text-slate-300">天</span>
                </div>

                <div className="flex items-center gap-1">
                  {DAY_PRESETS.map((preset) => {
                    const active = numericDays === preset && days !== '';
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setDays(String(preset))}
                        className={`font-mono-num cursor-pointer rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                          active
                            ? 'border-amber-400/45 bg-amber-400/15 text-amber-200'
                            : 'border-white/[0.08] bg-white/[0.03] text-slate-400 hover:border-white/15 hover:text-slate-200'
                        }`}
                      >
                        {preset}天
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Row 2: Extra Inclusion Checkboxes */}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-white/[0.07] pt-2.5">
                <Checkbox isSelected={includeLeft} onChange={setIncludeLeft}>
                  <Checkbox.Content className="gap-2 text-xs text-slate-200">
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <span>包含已离队 / 封禁</span>
                  </Checkbox.Content>
                </Checkbox>

                <Checkbox isSelected={includeUnknown} onChange={setIncludeUnknown}>
                  <Checkbox.Content className="gap-2 text-xs text-slate-200">
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <span>包含无近 14 天记录</span>
                  </Checkbox.Content>
                </Checkbox>
              </div>
            </div>

            {/* Admin-Only Silent Exemption Guard */}
            <div
              className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs transition-colors ${
                excludeProtected
                  ? 'border-amber-400/28 bg-amber-400/[0.06]'
                  : 'border-dashed border-slate-500/35 bg-white/[0.02]'
              }`}
            >
              <Checkbox isSelected={excludeProtected} onChange={setExcludeProtected}>
                <Checkbox.Content className="gap-2 text-xs text-slate-100">
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <Shield className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span className="font-medium">自动跳过内部保护成员</span>
                    <span className="rounded border border-white/10 bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-normal text-slate-300">
                      静默生效
                    </span>
                  </span>
                </Checkbox.Content>
              </Checkbox>

              <span
                className={`font-mono-num text-[11px] font-medium ${
                  result.skippedProtected > 0 ? 'text-amber-300' : 'text-slate-400'
                }`}
              >
                {result.skippedProtected > 0
                  ? `已静默跳过 ${result.skippedProtected} 人`
                  : '当前未命中保护成员'}
              </span>
            </div>

            {/* Format Switcher + Output Filename Meta */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 rounded-xl border border-white/[0.08] bg-black/30 p-1">
                  {(
                    [
                      ['text', '群公告纯文本'],
                      ['markdown', 'Markdown 表格'],
                      ['csv', 'CSV 表格'],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setFormat(k)}
                      className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                        format === k
                          ? 'bg-amber-400 text-slate-950 shadow-sm'
                          : 'text-slate-300 hover:bg-white/[0.06] hover:text-slate-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <span className="font-mono-num inline-flex items-center gap-1 text-[11px] text-slate-400">
                  <FileText className="h-3 w-3 text-slate-500" />
                  {filename}
                </span>
              </div>

              <TextArea
                aria-label="导出内容预览"
                value={result.text}
                readOnly
                rows={10}
                className="font-mono-num w-full resize-none rounded-xl border-white/[0.08] bg-[#0b0f17] text-xs leading-relaxed text-slate-200"
                fullWidth
              />
            </div>
          </Modal.Body>

          <Modal.Footer className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] pt-3">
            <span className="font-mono-num text-xs text-slate-400">
              {result.count > 0
                ? `共 ${result.count} 名待排查成员`
                : '当前条件下无待清理成员'}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onPress={handleDownload}>
                <Download className="h-3.5 w-3.5" />
                下载文件
              </Button>
              <Button variant="primary" size="sm" onPress={handleCopy}>
                <Copy className="h-3.5 w-3.5" />
                一键复制名单
              </Button>
            </div>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
