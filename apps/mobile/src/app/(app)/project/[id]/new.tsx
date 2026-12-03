import { isVoOriginEvent, VO_SOURCES, VO_STEPS, type VoSource } from '@shared/contracts/variations.ts';
import { formatShortDate, toSgt } from '@shared/deadlines/index.ts';
import type { Party } from '@shared/deadlines/rules.ts';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DateTimeField } from '@/components/deadlines/DateTimeField';
import { OptionSheet } from '@/components/OptionSheet';
import { MAX_ATTACHMENTS, PendingAttachments, RecordButton, usePhotoSource, useVoiceRecorder } from '@/components/vo/capture';
import { VoIcon } from '@/components/vo/icons';
import { canApprove, PeoplePicker } from '@/components/vo/PeoplePicker';
import { defaultPlan, planToJson, StepPlanner, type StepPlan } from '@/components/vo/StepPlanner';
import { useMyMembership } from '@/hooks/use-my-role';
import { useObligations } from '@/hooks/use-obligations';
import { useProjectMembers } from '@/hooks/use-project-members';
import { requestsKey } from '@/hooks/use-requests';
import { eventLabel, PARTIES, PARTY_LABEL, requestObligations, type ProjectEvent } from '@/lib/deadlines';
import { isConfirmingRole } from '@/lib/projects';
import { invalidateQueries } from '@/lib/query-cache';
import { requestErrorMessage } from '@/lib/requests';
import { supabase } from '@/lib/supabase';
import { cleanLine, cleanMultiline, uploadAttachments, voErrorMessage, type LocalAttachment } from '@/lib/variation-orders';
import { VO_SOURCE_LABEL } from '@/lib/vo-contract';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme/use-theme';

const inputClass =
  'min-h-[52px] rounded-button border border-border bg-surface px-4 font-manrope text-base text-text-primary focus:border-accent dark:border-border-dark dark:bg-surface-dark dark:text-text-primary-dark dark:focus:border-accent-dark';

function Label({ text, optional = false, className = '' }: { text: string; optional?: boolean; className?: string }) {
  return (
    <Text className={`mb-2 font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark ${className}`}>
      {text}
      {optional && <Text className="font-manrope text-text-secondary dark:text-text-secondary-dark"> (optional)</Text>}
    </Text>
  );
}

const KINDS = [
  { key: 'vo', label: 'VO', a11y: 'Variation order' },
  { key: 'rfi', label: 'RFI', a11y: 'Request for information' },
  { key: 'rfa', label: 'RFA', a11y: 'Request for approval' },
] as const;
type Kind = (typeof KINDS)[number]['key'];
const isKind = (v: string | undefined): v is Kind => KINDS.some((k) => k.key === v);

const COPY: Record<Kind, { title: string; intro: string; name: string; namePlaceholder: string; description: string; descriptionPlaceholder: string }> = {
  vo: {
    title: 'New variation order',
    intro: 'A change to the works. Photograph it, describe it, and choose who approves each step. Only the people you choose can see it.',
    name: 'Name',
    namePlaceholder: 'e.g. Relocate kitchen wall',
    description: 'Description',
    descriptionPlaceholder: 'What changes, and why',
  },
  rfi: {
    title: 'New RFI',
    intro: 'A question that needs an answer: a clash, a missing detail, conflicting drawings. The response deadline starts when you send it.',
    name: 'Subject',
    namePlaceholder: 'e.g. Beam depth at grid C4',
    description: 'Question',
    descriptionPlaceholder: 'What do you need to know? Which drawings or clauses?',
  },
  rfa: {
    title: 'New RFA',
    intro: 'Something that needs approval: a material, a product, a substitution or a method. The review deadline starts when you send it.',
    name: 'Subject',
    namePlaceholder: 'e.g. Alternative floor tile, Level 2',
    description: 'What needs approval',
    descriptionPlaceholder: 'Product, specification reference, why it is proposed',
  },
};

const ordered = (m: StepPlan): StepPlan => new Map(VO_STEPS.filter((s) => m.has(s)).map((s) => [s, m.get(s)!]));

/** Given orally on site: the written confirmation (the instruction step) is always needed. */
const withInstruction = (prev: StepPlan): StepPlan => (prev.has('instructed') ? prev : ordered(new Map(prev).set('instructed', [])));

/** From an instruction already logged, you are on that step, so linking it completes it. */
function planForInstruction(prev: StepPlan, me: string | undefined): StepPlan {
  if (!me || (prev.get('instructed') ?? []).length > 0) return prev;
  return ordered(new Map(prev).set('instructed', [me]));
}

const isInstruction = (e: ProjectEvent) => e.event_type === 'instruction_issued' || e.event_type === 'oral_instruction_confirmed';
const NONE = 'None';

/**
 * Raise a VO, an RFI or an RFA. Route params: `type` (vo | rfi | rfa) and `event` (a VO's
 * "came from" record: an instruction, RFI or RFA already logged).
 *
 * A VO can come from a record (an instruction starts it instructed; an RFI / RFA answer leaves it
 * identified until the instruction is logged) or be given orally on site (it starts unconfirmed
 * and the written confirmation deadline starts at once).
 */
export default function NewItem() {
  const { id, type, event: initialEvent } = useLocalSearchParams<{ id: string; type?: string; event?: string }>();
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const { session } = useAuth();
  const me = session?.user.id;
  const { members, loading: membersLoading } = useProjectMembers(id);
  const { membership } = useMyMembership(id);
  const canChooseAgreed = membership?.role === 'owner' || (membership?.role === 'member' && isConfirmingRole(membership.job_role));

  const [kind, setKind] = useState<Kind>(isKind(type) ? type : 'vo');
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [requestedBy, setRequestedBy] = useState('');
  const [description, setDescription] = useState('');
  const [media, setMedia] = useState<LocalAttachment[]>([]);
  const [picks, setPicks] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'source' | 'party' | 'record' | null>(null);

  // VO only
  const [plan, setPlan] = useState<StepPlan>(defaultPlan);
  const [source, setSource] = useState<VoSource | null>(null);
  const [oral, setOral] = useState(false);
  const [instructingParty, setInstructingParty] = useState<Party | null>(null);
  const [receivedAt, setReceivedAt] = useState(() => new Date());
  const [reference, setReference] = useState('');
  // Opened from an RFI / RFA ("Raise a VO"): it is chosen once the events have loaded.
  const [recordId, setRecordId] = useState<string | null>(initialEvent ?? null);

  // RFI / RFA only
  const [responders, setResponders] = useState<Set<string>>(new Set());

  const { events } = useObligations(id);
  // Instructions not yet tied to a VO (not for an oral instruction: that is the instruction), and
  // RFIs / RFAs, which stay project records, so one answer can start several VOs.
  const records = useMemo(
    () => events.filter((e) => !e.variation_order_id && ((!oral && isInstruction(e)) || isVoOriginEvent(e.event_type))),
    [events, oral],
  );
  const record = records.find((e) => e.id === recordId) ?? null;
  const recordName = (e: ProjectEvent) =>
    [e.reference, eventLabel(e.event_type), e.notes && e.notes.length > 40 ? `${e.notes.slice(0, 40)}…` : e.notes, formatShortDate(toSgt(new Date(e.sent_at)).date, true)]
      .filter(Boolean)
      .join(' · ');

  // Prefill from the record once, when it is chosen (or arrives, when passed in the route).
  const [prefilledFor, setPrefilledFor] = useState<string | null>(null);
  if (record && prefilledFor !== record.id) {
    setPrefilledFor(record.id);
    if (isInstruction(record)) setPlan((prev) => planForInstruction(prev, me));
    if (!name) {
      // Requests log their subject as the event's notes (migration 0030).
      if (isVoOriginEvent(record.event_type) && record.notes && record.notes.length <= 160) setName(record.notes);
      else if (record.reference) setName(`${record.reference} works`);
    }
    if (record.raised_by_party && !requestedBy) setRequestedBy(PARTY_LABEL[record.raised_by_party]);
  }

  const recorder = useVoiceRecorder();
  const remaining = MAX_ATTACHMENTS - media.length;
  const { openPhotoSource, photoSheet } = usePhotoSource((photos) => setMedia((m) => [...m, ...photos]), remaining);

  const others = useMemo(() => members.filter((m) => m.user_id !== me), [members, me]);
  const isVo = kind === 'vo';
  const copy = COPY[kind];

  // People who answer / approve are included already; "Also include" lists the rest.
  const assigned = isVo ? new Set([...plan.values()].flat()) : responders;
  const includeOptions = others.filter((m) => !assigned.has(m.user_id));
  const participants = [...picks].filter((uid) => !assigned.has(uid));
  const reach = new Set([...assigned, ...participants].filter((uid) => uid !== me)).size;
  const everyoneIncluded = includeOptions.length > 0 && includeOptions.every((m) => picks.has(m.user_id));
  const firstStep = [...plan.keys()][0];
  const firstStepEmpty = !!firstStep && (plan.get(firstStep) ?? []).length === 0;

  const voName = name.trim();
  const voLocation = location.trim();
  const voRequestedBy = requestedBy.trim();
  const voDescription = description.trim();
  const valid =
    voName.length > 0 &&
    cleanLine(voName, 160) &&
    cleanLine(voLocation, 160) &&
    voRequestedBy.length > 0 &&
    cleanLine(voRequestedBy, 120) &&
    cleanMultiline(voDescription, 4000) &&
    (!isVo || !oral || (!!instructingParty && cleanLine(reference.trim(), 60)));
  const canSend = valid && !sending && !recorder.recording;

  const chooseKind = (next: Kind) => {
    setKind(next);
    setError(null);
  };

  const toggleOral = (on: boolean) => {
    setOral(on);
    if (on) {
      setPlan(withInstruction);
      if (record && isInstruction(record)) setRecordId(null);
    }
  };

  const sendRequest = async (k: 'rfi' | 'rfa') => {
    const attachments = await uploadAttachments(id, media);
    const res = await supabase.rpc('create_project_request', {
      pid: id,
      req_kind: k,
      req_name: voName,
      req_requested_by: voRequestedBy,
      req_location: voLocation || null,
      req_description: voDescription || null,
      attachments,
      responders: [...responders],
      participants,
    });
    if (res.error) throw res.error;
    // Starts the response deadline now (cron catches up otherwise).
    await requestObligations(id);
    invalidateQueries(requestsKey(id));
    return { request: (res.data as { request_id: string }).request_id };
  };

  const sendVo = async () => {
    const attachments = await uploadAttachments(id, media);
    let vid: string;
    if (oral) {
      const res = await supabase.rpc('record_site_instruction', {
        pid: id,
        vo_name: voName,
        vo_requested_by: voRequestedBy,
        instructing_party: instructingParty,
        received_at: receivedAt.toISOString(),
        vo_location: voLocation || null,
        vo_description: voDescription || null,
        ev_reference: reference.trim().replace(/-$/, '') || null,
        attachments,
        steps: planToJson(plan),
        participants,
      });
      if (res.error) throw res.error;
      vid = (res.data as { variation_order_id: string }).variation_order_id;
      // Starts the written confirmation deadline now (cron catches up otherwise).
      await requestObligations(id);
    } else {
      const res = await supabase.rpc('create_variation_order', {
        pid: id,
        vo_name: voName,
        vo_requested_by: voRequestedBy,
        vo_location: voLocation || null,
        vo_description: voDescription || null,
        attachments,
        steps: planToJson(plan),
        participants,
      });
      if (res.error) throw res.error;
      vid = res.data as string;
    }

    // The VO exists from here on; a failure below is reported but does not lose it.
    // Source first: an RFI / RFA origin only sets the source when there is none.
    const problems: string[] = [];
    if (source) {
      const r = await supabase.rpc('update_variation_contract', { vid, patch: { source } });
      if (r.error) problems.push(`its source (${voErrorMessage(r.error)})`);
    }
    if (record) {
      const r = isInstruction(record)
        ? await supabase.rpc('link_variation_instruction', { vid, eid: record.id })
        : await supabase.rpc('link_variation_origin', { vid, eid: record.id });
      if (r.error) problems.push(`the link to ${record.reference ?? eventLabel(record.event_type).toLowerCase()} (${voErrorMessage(r.error)})`);
    }
    if (problems.length) {
      Alert.alert('VO created', `It was saved without ${problems.join(' and ')}. You can set these on the VO's Contract screen.`);
    }
    return { vo: vid };
  };

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    setError(null);
    try {
      const opened = isVo ? await sendVo() : await sendRequest(kind);
      // Logged events (instructions, RFIs / RFAs) are not on Realtime.
      invalidateQueries(`project:${id}:obligations`);
      invalidateQueries(`project:${id}:vos`);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      // Back to the project, then open what was just sent.
      router.dismissTo({ pathname: '/project/[id]', params: { id, ...opened } });
    } catch (e) {
      setError(isVo ? voErrorMessage(e) : requestErrorMessage(e));
      setSending(false);
    }
  };

  const pickerButton = (label: string, value: string | null, which: NonNullable<typeof sheet>, placeholder: string) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value ?? placeholder}. Change`}
      onPress={() => setSheet(which)}
      className="min-h-[52px] justify-center rounded-button border border-border bg-surface px-4 active:opacity-70 dark:border-border-dark dark:bg-surface-dark">
      <Text className={`font-manrope text-base ${value ? 'text-text-primary dark:text-text-primary-dark' : 'text-text-secondary dark:text-text-secondary-dark'}`}>
        {value ?? placeholder}
      </Text>
    </Pressable>
  );

  const sendLabel = isVo
    ? oral
      ? 'Record site instruction'
      : reach > 0
        ? `Send to ${reach} ${reach === 1 ? 'person' : 'people'}`
        : 'Create VO'
    : `Send ${kind.toUpperCase()}`;

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      className="flex-1 bg-background dark:bg-background-dark"
      style={{ paddingTop: insets.top }}>
      <ScrollView contentContainerClassName="px-6 pt-4" contentContainerStyle={{ paddingBottom: insets.bottom + 40 }} keyboardShouldPersistTaps="handled">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancel"
          onPress={() => router.back()}
          hitSlop={8}
          className="min-h-11 justify-center self-start active:opacity-70">
          <Text className="font-manrope-semibold text-base text-accent dark:text-accent-dark">‹ Cancel</Text>
        </Pressable>

        <Text accessibilityRole="header" className="mb-4 font-manrope-bold text-2xl text-text-primary dark:text-text-primary-dark">
          {copy.title}
        </Text>

        <Label text="What is it?" />
        <View accessibilityRole="radiogroup" className="mb-2 flex-row rounded-button border border-border bg-surface p-1 dark:border-border-dark dark:bg-surface-dark">
          {KINDS.map((k) => {
            const selected = kind === k.key;
            return (
              <Pressable
                key={k.key}
                accessibilityRole="radio"
                accessibilityLabel={k.a11y}
                accessibilityState={{ selected }}
                onPress={() => chooseKind(k.key)}
                className={`min-h-11 flex-1 items-center justify-center rounded-lg px-1 ${selected ? 'bg-background dark:bg-background-dark' : ''} active:opacity-70`}>
                <Text
                  className={
                    selected
                      ? 'font-manrope-bold text-sm text-text-primary dark:text-text-primary-dark'
                      : 'font-manrope-semibold text-sm text-text-secondary dark:text-text-secondary-dark'
                  }>
                  {k.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text className="mb-6 font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">{copy.intro}</Text>

        <Label text="Photos and voice note" optional />
        <View className="gap-3 rounded-card border border-border bg-surface p-3 dark:border-border-dark dark:bg-surface-dark">
          <PendingAttachments items={media} onRemove={(i) => setMedia((m) => m.filter((_, j) => j !== i))} />
          <View className="flex-row items-center gap-2">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add photo"
              disabled={remaining <= 0 || sending}
              onPress={openPhotoSource}
              className={`min-h-11 flex-1 flex-row items-center justify-center gap-2 rounded-button border border-border dark:border-border-dark ${remaining <= 0 ? 'opacity-40' : 'active:opacity-70'}`}>
              <VoIcon name="camera" color={theme.textPrimary} size={20} />
              <Text className="font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark">Add photo</Text>
            </Pressable>
            <View className="min-h-11 flex-1 flex-row items-center justify-center gap-1 rounded-button border border-border dark:border-border-dark">
              <RecordButton recorder={recorder} disabled={(remaining <= 0 && !recorder.recording) || sending} onRecorded={(v) => setMedia((m) => [...m, v])} />
              {!recorder.recording && (
                <Text className="font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark">Voice note</Text>
              )}
            </View>
          </View>
        </View>

        <Label text={copy.name} className="mt-5" />
        <TextInput
          accessibilityLabel={copy.name}
          value={name}
          onChangeText={setName}
          placeholder={copy.namePlaceholder}
          placeholderTextColor={theme.textSecondary}
          maxLength={160}
          returnKeyType="next"
          className={inputClass}
        />

        <Label text="Location" optional className="mt-4" />
        <TextInput
          accessibilityLabel="Location"
          value={location}
          onChangeText={setLocation}
          placeholder="e.g. Level 2, Unit 4, grid C4"
          placeholderTextColor={theme.textSecondary}
          maxLength={160}
          className={inputClass}
        />

        <Label text="Requested by" className="mt-4" />
        <TextInput
          accessibilityLabel="Requested by"
          value={requestedBy}
          onChangeText={setRequestedBy}
          placeholder={isVo ? 'e.g. Client, structural engineer' : 'e.g. Main contractor, M&E subcontractor'}
          placeholderTextColor={theme.textSecondary}
          maxLength={120}
          className={inputClass}
        />

        <Label text={copy.description} optional className="mt-4" />
        <TextInput
          accessibilityLabel={copy.description}
          value={description}
          onChangeText={setDescription}
          placeholder={copy.descriptionPlaceholder}
          placeholderTextColor={theme.textSecondary}
          maxLength={4000}
          multiline
          textAlignVertical="top"
          className={`${inputClass} min-h-28 py-3`}
        />

        {isVo && (
          <>
            <Label text="Source" optional className="mt-4" />
            {pickerButton('Source', source ? VO_SOURCE_LABEL[source] : null, 'source', 'e.g. contractor proposal, client request')}

            <Label text="Came from" optional className="mt-4" />
            {records.length === 0 && !record ? (
              <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
                No logged instructions, RFIs or RFAs to link.
              </Text>
            ) : (
              pickerButton('Came from', record ? recordName(record) : null, 'record', 'An instruction, RFI or RFA')
            )}
            {record && (
              <Text className="mt-2 font-manrope text-xs text-text-secondary dark:text-text-secondary-dark">
                {isInstruction(record)
                  ? 'The VO starts as instructed. The instruction and its deadlines become part of this VO, so only the people you include will see them.'
                  : `The VO starts as identified: ${record.event_type.startsWith('rfa') ? 'approving an RFA' : 'an RFI response'} is not an instruction to vary. Log the instruction when it is issued.`}
              </Text>
            )}

            <View className="mt-5 min-h-12 flex-row items-center justify-between gap-3">
              <View className="flex-1">
                <Text className="font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark">Given orally on site</Text>
                <Text className="font-manrope text-xs text-text-secondary dark:text-text-secondary-dark">
                  Someone asked for extra work without a written instruction. The VO starts unconfirmed and the deadline to confirm it in writing starts at once.
                </Text>
              </View>
              <Switch accessibilityLabel="Given orally on site" value={oral} onValueChange={toggleOral} trackColor={{ true: theme.accent }} />
            </View>
            {oral && (
              <View className="gap-1">
                <Label text="Instructed by (party)" className="mt-3" />
                {pickerButton('Instructed by', instructingParty ? PARTY_LABEL[instructingParty] : null, 'party', 'Choose who gave the instruction')}
                <Label text="When" className="mt-4" />
                <DateTimeField accessibilityLabel="When the instruction was given" value={receivedAt} onChange={setReceivedAt} maximumDate={new Date()} />
                <Label text="Reference" optional className="mt-4" />
                <TextInput
                  accessibilityLabel="Reference"
                  value={reference}
                  onChangeText={setReference}
                  placeholder="e.g. OI-003, site diary page"
                  placeholderTextColor={theme.textSecondary}
                  autoCapitalize="characters"
                  maxLength={60}
                  className={inputClass}
                />
              </View>
            )}

            <Text className="mb-1 mt-5 font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark">Approval steps</Text>
            <Text className="mb-2 font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
              Turn off the steps this VO doesn’t need. You can add people to a step later.
            </Text>
            {membersLoading ? (
              <ActivityIndicator color={theme.accent} />
            ) : (
              <StepPlanner plan={plan} onChange={setPlan} members={members} me={me} locked={oral ? ['instructed'] : []} canChooseAgreed={canChooseAgreed} />
            )}
            {firstStepEmpty && !membersLoading && (
              <Text className="mt-2 font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
                Nobody is on the first step yet, so the VO will wait there until someone is added.
              </Text>
            )}
          </>
        )}

        {!isVo && (
          <>
            <Text className="mb-1 mt-5 font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark">
              {kind === 'rfi' ? 'Who must answer' : 'Who reviews'}
            </Text>
            <Text className="mb-2 font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
              {kind === 'rfi' ? 'They are asked to answer and can record the response.' : 'They can approve, approve as noted, or reject.'} A project owner can also respond.
            </Text>
            {membersLoading ? (
              <ActivityIndicator color={theme.accent} />
            ) : others.filter(canApprove).length === 0 ? (
              <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
                No other owners or members yet. Add people from the Members tab, or send it and a project owner can respond.
              </Text>
            ) : (
              <PeoplePicker members={others.filter(canApprove)} value={responders} onChange={setResponders} />
            )}
          </>
        )}

        <View className="mb-2 mt-5 flex-row items-center justify-between">
          <Text className="font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark">Also include</Text>
          {includeOptions.length > 1 && (
            <Pressable
              accessibilityRole="button"
              onPress={() => setPicks(everyoneIncluded ? new Set() : new Set(includeOptions.map((m) => m.user_id)))}
              hitSlop={8}
              className="min-h-11 justify-center active:opacity-70">
              <Text className="font-manrope-semibold text-sm text-accent dark:text-accent-dark">{everyoneIncluded ? 'Clear' : 'Include everyone'}</Text>
            </Pressable>
          )}
        </View>
        {membersLoading ? (
          <ActivityIndicator color={theme.accent} />
        ) : others.length === 0 ? (
          <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
            You are the only person in this project. Add people from the Members tab first.
          </Text>
        ) : (
          <>
            {includeOptions.length > 0 && <PeoplePicker members={includeOptions} value={picks} onChange={setPicks} />}
            <Text className="mt-2 font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
              {isVo
                ? 'People on a step are included automatically. Others in the project will not see this VO.'
                : `Owners and members can see every ${kind.toUpperCase()}. Guests and viewers see it only if included. Everyone you choose is notified.`}
            </Text>
          </>
        )}

        {error && (
          <Text accessibilityRole="alert" className="mt-4 font-manrope text-sm text-red-700 dark:text-red-400">
            Error: {error}
          </Text>
        )}

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !canSend, busy: sending }}
          disabled={!canSend}
          onPress={send}
          className={`mt-6 min-h-12 items-center justify-center rounded-button bg-accent dark:bg-accent-dark ${canSend ? 'active:opacity-80' : 'opacity-40'}`}>
          {sending ? (
            <ActivityIndicator color={theme.textOnAccent} />
          ) : (
            <Text className="font-manrope-semibold text-base text-text-on-accent dark:text-text-on-accent-dark">{sendLabel}</Text>
          )}
        </Pressable>
      </ScrollView>
      {photoSheet}
      <OptionSheet
        visible={!!sheet}
        title={sheet === 'source' ? 'Source' : sheet === 'party' ? 'Instructed by' : 'Came from'}
        options={
          sheet === 'source'
            ? [...VO_SOURCES.map((x) => VO_SOURCE_LABEL[x]), NONE]
            : sheet === 'party'
              ? PARTIES.map((p) => PARTY_LABEL[p])
              : [...records.map(recordName), NONE]
        }
        selected={
          sheet === 'source'
            ? source ? VO_SOURCE_LABEL[source] : NONE
            : sheet === 'party'
              ? instructingParty ? PARTY_LABEL[instructingParty] : null
              : record ? recordName(record) : NONE
        }
        onSelect={(o) => {
          const which = sheet;
          setSheet(null);
          if (which === 'source') setSource(VO_SOURCES.find((x) => VO_SOURCE_LABEL[x] === o) ?? null);
          else if (which === 'party') setInstructingParty(PARTIES.find((p) => PARTY_LABEL[p] === o) ?? null);
          else setRecordId(records.find((x) => recordName(x) === o)?.id ?? null);
        }}
        onClose={() => setSheet(null)}
      />
    </KeyboardAvoidingView>
  );
}
