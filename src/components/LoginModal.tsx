import { useState } from 'react';
import { Button, Input, Modal, toast } from '@heroui/react';
import { Lock } from 'lucide-react';
import { api } from '../api/client';

interface LoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export function LoginModal({ isOpen, onClose, onSuccess }: LoginModalProps) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!password.trim()) {
      setError('请输入管理员密码');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await api.login(password);
      setPassword('');
      toast.success('已进入管理员模式');
      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal.Backdrop
      isOpen={isOpen}
      onOpenChange={(open) => !open && onClose()}
      variant="blur"
    >
      <Modal.Container size="sm">
        <Modal.Dialog className="border border-slate-900/10 bg-overlay shadow-2xl dark:border-white/12">
          <Modal.CloseTrigger />
          <form onSubmit={handleSubmit}>
            <Modal.Header className="border-b border-slate-900/[0.08] pb-4 dark:border-white/[0.08]">
              <Modal.Heading className="flex items-center gap-2.5 text-base font-bold text-slate-900 dark:text-slate-50">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-500/15 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300">
                  <Lock className="h-4 w-4" />
                </span>
                <span>管理员登录</span>
              </Modal.Heading>
            </Modal.Header>
            <Modal.Body className="space-y-4">
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                公开面板默认只读，管理员登录后可配置战队、导入成员及管理数据同步。
              </p>
              <div className="space-y-1.5">
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="输入管理员密码"
                  autoFocus
                  fullWidth
                />
                {error && <div className="text-xs text-rose-600 dark:text-rose-400">{error}</div>}
              </div>
            </Modal.Body>
            <Modal.Footer className="border-t border-slate-900/[0.08] pt-4 dark:border-white/[0.08]">
              <Button type="button" variant="secondary" size="sm" onPress={onClose}>
                取消
              </Button>
              <Button type="submit" variant="primary" size="sm" isDisabled={submitting}>
                {submitting ? '验证中…' : '确认登录'}
              </Button>
            </Modal.Footer>
          </form>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
