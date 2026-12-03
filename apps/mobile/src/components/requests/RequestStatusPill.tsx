import { StatusPill, type Tone } from '@/components/vo/ContractStatusPill';
import type { VoIconName } from '@/components/vo/icons';
import { REQUEST_STATUS_LABEL, type RequestStatus } from '@/lib/requests';

// Never colour alone: every status has its own icon and label.
const STATUS: Record<RequestStatus, { icon: VoIconName; tone: Tone }> = {
  open: { icon: 'clock', tone: 'amber' },
  answered: { icon: 'check', tone: 'green' },
  approved: { icon: 'check', tone: 'green' },
  approved_as_noted: { icon: 'alert', tone: 'blue' },
  rejected: { icon: 'close', tone: 'red' },
  withdrawn: { icon: 'close', tone: 'neutral' },
};

export function RequestStatusPill({ status }: { status: RequestStatus }) {
  const s = STATUS[status];
  return <StatusPill icon={s.icon} tone={s.tone} label={REQUEST_STATUS_LABEL[status]} />;
}
