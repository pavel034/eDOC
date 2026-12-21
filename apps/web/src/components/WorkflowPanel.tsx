import { useState } from 'react';
import { Alert, App, Button, Card, Empty, Input, Modal, Select, Space, Steps, Tag, Timeline, Tooltip, Typography } from 'antd';
import { CheckOutlined, CloseOutlined, CommentOutlined, RollbackOutlined, SendOutlined, ShareAltOutlined, StopOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type WfInstance, type WfTask, type WfTemplate } from '../api';
import { useAuth } from '../auth';
import { useEdmsLookups } from './EdmsTags';

export const WF_STATUS: Record<string, [string, string]> = {
  in_progress: ['In approval', 'gold'], approved: ['Approved', 'green'], rejected: ['Rejected', 'red'], returned: ['Returned', 'orange'], cancelled: ['Withdrawn', 'default'],
};
const ACTION_LABEL: Record<string, string> = {
  submit: 'Submitted', approve: 'Approved', reject: 'Rejected', return: 'Returned', forward: 'Forwarded', comment: 'Commented', escalate: 'Escalated (overdue)',
  cancel: 'Withdrawn', complete: 'Fully approved',
};
const ACTION_COLOR: Record<string, string> = { approve: 'green', complete: 'green', reject: 'red', return: 'orange', escalate: 'red', cancel: 'gray', submit: 'blue' };

function TaskActions({ task, onDone }: { task: WfTask; onDone: (i: WfInstance) => void }) {
  const { message } = App.useApp();
  const lookups = useEdmsLookups();
  const [mode, setMode] = useState<null | 'approve' | 'reject' | 'return' | 'forward' | 'comment'>(null);
  const [comment, setComment] = useState('');
  const [to, setTo] = useState<number | undefined>();
  const act = useMutation({
    mutationFn: () => api<WfInstance>(`/workflow/tasks/${task.id}/${mode}`, { body: { comment: comment || undefined, to_user_id: to } }),
    onSuccess: (i) => { message.success({ approve: 'Approved', reject: 'Rejected', return: 'Returned to the submitter', forward: 'Forwarded', comment: 'Comment added' }[mode!]); setMode(null); setComment(''); setTo(undefined); onDone(i); },
    onError: (e: Error) => message.error(e.message),
  });
  const needsComment = mode === 'reject' || mode === 'return' || mode === 'comment';
  return (
    <>
      <Space wrap>
        <Button type="primary" icon={<CheckOutlined />} onClick={() => setMode('approve')}>Approve</Button>
        <Button icon={<RollbackOutlined />} onClick={() => setMode('return')}>Return</Button>
        <Button danger icon={<CloseOutlined />} onClick={() => setMode('reject')}>Reject</Button>
        <Button icon={<ShareAltOutlined />} onClick={() => setMode('forward')}>Forward</Button>
        <Button type="text" icon={<CommentOutlined />} onClick={() => setMode('comment')}>Comment</Button>
      </Space>
      <Modal
        open={!!mode} onCancel={() => setMode(null)} onOk={() => act.mutate()} confirmLoading={act.isPending}
        title={mode && { approve: `Approve: ${task.step_name}`, reject: 'Reject', return: 'Return to the submitter', forward: 'Forward this step', comment: 'Add a comment' }[mode]}
        okText={mode === 'approve' ? 'Approve' : mode === 'reject' ? 'Reject' : mode === 'return' ? 'Return' : mode === 'forward' ? 'Forward' : 'Add comment'}
        okButtonProps={{ danger: mode === 'reject', disabled: (needsComment && !comment.trim()) || (mode === 'forward' && !to) }}
      >
        {task.on_behalf_of && <Alert type="info" showIcon style={{ marginBottom: 12 }} title="You are acting as a delegate. The record will show whom you acted for." />}
        {mode === 'forward' && (
          <Select showSearch optionFilterProp="label" placeholder="Forward to" style={{ width: '100%', marginBottom: 12 }} value={to} onChange={setTo}
            options={lookups.data?.users.map((u) => ({ value: u.id, label: `${u.full_name} (${u.username})` }))} />
        )}
        <Input.TextArea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={needsComment ? 'Required: say why' : 'Comment (optional)'} maxLength={2000} />
      </Modal>
    </>
  );
}

/** The approval of a document or letter: steps, actions for the current user, and the full history. */
export function WorkflowPanel({ queryKey, current, module, canSubmit, startPath, onChange }: {
  queryKey: unknown[]; current: WfInstance | null; module: 'document' | 'outgoing'; canSubmit: boolean; startPath: string; onChange?: () => void;
}) {
  const { message, modal } = App.useApp();
  const { can } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [tpl, setTpl] = useState<number | undefined>();
  const [comment, setComment] = useState('');
  const { data: templates = [] } = useQuery({ queryKey: ['wf-templates', module], queryFn: () => api<WfTemplate[]>(`/workflow/templates?module=${module}`), enabled: canSubmit && can('workflow.submit') });
  const refresh = () => { qc.invalidateQueries({ queryKey }); qc.invalidateQueries({ queryKey: ['wf'] }); qc.invalidateQueries({ queryKey: ['notifications'] }); onChange?.(); };
  const start = useMutation({
    mutationFn: () => api(startPath, { body: { template_id: tpl, comment: comment || undefined } }),
    onSuccess: () => { message.success('Sent for approval'); setOpen(false); setComment(''); refresh(); },
    onError: (e: Error) => message.error(e.message),
  });
  const cancel = useMutation({
    mutationFn: () => api(`/workflow/instances/${current!.id}/cancel`, { body: {} }),
    onSuccess: () => { message.success('Withdrawn'); refresh(); },
    onError: (e: Error) => message.error(e.message),
  });
  const running = current?.status === 'in_progress';
  const chosen = templates.find((t) => t.id === tpl);

  const submitButton = canSubmit && can('workflow.submit') && !running && (
    <Button type="primary" icon={<SendOutlined />} onClick={() => { setTpl(templates[0]?.id); setOpen(true); }}>Send for approval</Button>
  );
  const status = current ? WF_STATUS[current.status] ?? [current.status, 'default'] : null;
  return (
    <Card size="small" title={<Space>Approval{status && <Tag color={status[1]}>{status[0]}</Tag>}</Space>}
      extra={<Space>{submitButton}{current?.can_cancel && <Button size="small" icon={<StopOutlined />} onClick={() => modal.confirm({ title: 'Withdraw this approval?', onOk: () => cancel.mutateAsync() })}>Withdraw</Button>}</Space>}>
      {!current ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Not sent for approval yet" /> : (
        <>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{current.template_name} · submitted by {current.started_by_name} on {dayjs(current.started_at).format('D MMM YYYY, HH:mm')}</Typography.Text>
          <Steps
            size="small" orientation="vertical" style={{ marginTop: 12 }}
            current={current.status === 'approved' ? current.steps.length : current.current_step}
            status={current.status === 'rejected' ? 'error' : current.status === 'in_progress' ? 'process' : current.status === 'approved' ? 'finish' : 'wait'}
            items={current.steps.map((s, i) => {
              const tasks = current.tasks.filter((k) => k.step_no === i);
              return {
                title: <span>{s.name}{s.mode === 'all' && s.assignees.length > 1 ? <Tag style={{ marginLeft: 6 }}>all must approve</Tag> : null}</span>,
                content: (
                  <Space orientation="vertical" size={6} style={{ width: '100%', marginBottom: 8 }}>
                    {tasks.length === 0 && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{s.assignees.join(', ')}{s.sla_hours ? ` · ${s.sla_hours} h` : ''}</Typography.Text>}
                    {tasks.map((k) => (
                      <div key={k.id} style={{ fontSize: 13 }}>
                        <Tag>{k.assignee_type}</Tag>{k.assignee}{' '}
                        {k.status === 'pending' ? (
                          <>
                            <Tag color={k.due_at && dayjs(k.due_at).isBefore(dayjs()) ? 'red' : 'gold'}>{k.due_at ? `due ${dayjs(k.due_at).format('D MMM, HH:mm')}` : 'waiting'}</Tag>
                            {!k.can_act && k.blocked_reason && k.blocked_reason !== 'This step is not assigned to you' && <Tooltip title={k.blocked_reason}><Tag>you can't decide this</Tag></Tooltip>}
                          </>
                        ) : (
                          <Typography.Text type="secondary"> · {k.status}{k.acted_by_name ? ` by ${k.acted_by_name}` : ''}{k.acted_for_name ? ` for ${k.acted_for_name}` : ''}{k.acted_at ? `, ${dayjs(k.acted_at).format('D MMM HH:mm')}` : ''}</Typography.Text>
                        )}
                        {k.comment && <div style={{ color: '#5b6b73', fontStyle: 'italic' }}>"{k.comment}"</div>}
                        {k.can_act && <div style={{ marginTop: 6 }}><TaskActions task={k} onDone={() => refresh()} /></div>}
                      </div>
                    ))}
                  </Space>
                ),
              };
            })}
          />
          <Typography.Text strong style={{ display: 'block', margin: '8px 0' }}>History</Typography.Text>
          <Timeline items={current.history.map((h) => ({
            color: ACTION_COLOR[h.action] ?? 'gray',
            content: <span><b>{ACTION_LABEL[h.action] ?? h.action}</b>{h.user ? ` by ${h.user}` : ''}{h.on_behalf_of_name ? ` for ${h.on_behalf_of_name}` : ''}{h.detail ? ` · ${h.detail}` : ''}<br /><small style={{ color: '#888' }}>{dayjs(h.at).format('D MMM YYYY, HH:mm')}</small>{h.comment && <div style={{ color: '#5b6b73' }}>"{h.comment}"</div>}</span>,
          }))} />
        </>
      )}
      <Modal open={open} title="Send for approval" onCancel={() => setOpen(false)} onOk={() => start.mutate()} okButtonProps={{ disabled: !tpl, loading: start.isPending }} okText="Send">
        <Select style={{ width: '100%' }} value={tpl} onChange={setTpl} options={templates.map((t) => ({ value: t.id, label: t.name }))} placeholder="Approval workflow" />
        {chosen && (
          <div style={{ margin: '12px 0' }}>
            {chosen.description && <p style={{ color: '#5b6b73', marginTop: 0 }}>{chosen.description}</p>}
            <ol style={{ paddingLeft: 20, margin: 0 }}>{chosen.steps.map((s, i) => <li key={i}>{s.name} <Typography.Text type="secondary">({s.assignees.join(s.mode === 'all' ? ' and ' : ' or ')})</Typography.Text></li>)}</ol>
          </div>
        )}
        <Input.TextArea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Note to the approvers (optional)" />
      </Modal>
    </Card>
  );
}
