// Make or change a smart playlist (Pro): a name, rules, all-or-any, an order and an optional limit in songs or minutes.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { attempt } from '@/components/attempt';
import { menu, notify } from '@/components/confirm';
import { Missing } from '@/components/detail';
import { Icon, IconButton } from '@/components/music';
import { Button, Field, H2, Muted, Segmented, useClock } from '@/components/ui';
import { pointsAt, type Rule, runSmart, type Smart } from '@/lib/library';
import { useHeaderAction } from '@/lib/header';
import { usePro } from '@/lib/pro';
import { NEEDS_PRO } from '@/lib/pro-common';
import { defaultRule, FIELDS, hasValue, isText, OPS, parseWhole, ruleProblem, SORTS, sortLabel, unit, withOp } from '@/lib/smart-words';
import { saveSmart, useData } from '@/lib/store';
import { F, S, themed, useC } from '@/theme';

type Starter = { name: string; rules: Rule[]; sort: Smart['sort']; match?: Smart['match']; limit?: number; limitBy?: Smart['limitBy'] };
const STARTERS: Starter[] = [
  { name: 'Favourites', rules: [{ field: 'rating', op: 'atLeast', value: 4 }], sort: 'plays' },
  { name: 'Forgotten favourites', rules: [{ field: 'rating', op: 'atLeast', value: 4 }, { field: 'played', op: 'notWithinDays', value: 60 }], sort: 'leastRecent' },
  // The iTunes classic: the 50 songs you've gone longest without hearing, so the whole library comes round in turn.
  { name: 'Rotation', rules: [{ field: 'plays', op: 'atLeast', value: 1 }], sort: 'leastRecent', limit: 50 },
  { name: 'Never played', rules: [{ field: 'played', op: 'never', value: 30 }], sort: 'random' },
  { name: 'Unrated', rules: [{ field: 'rating', op: 'is', value: 0 }], sort: 'random' },
  { name: 'Often skipped', rules: [{ field: 'skips', op: 'atLeast', value: 3 }], sort: 'plays' },
  { name: 'Added in the last 30 days', rules: [{ field: 'added', op: 'withinDays', value: 30 }], sort: 'added' },
  { name: 'An hour of music', rules: [{ field: 'rating', op: 'atLeast', value: 3 }], sort: 'random', limit: 60, limitBy: 'minutes' },
  { name: 'Lossless', match: 'any', sort: 'artist',
    rules: [{ field: 'format', op: 'is', value: 'flac' }, { field: 'format', op: 'is', value: 'wav' }, { field: 'format', op: 'is', value: 'aiff' }] },
];

export default function SmartEdit() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const st = useSt();
  const c = useC();
  const { pro } = usePro();
  const { smart, tracks, playlists } = useData();
  const old = id ? smart.find(s => s.id === id) : undefined;
  useHeaderAction('smart-edit', save, pro ? 'Save' : null);
  const [name, setName] = useState(old?.name ?? '');
  const [rules, setRules] = useState<Rule[]>(old?.rules ?? []);
  const [match, setMatch] = useState<Smart['match']>(old?.match ?? 'all');
  const [sort, setSort] = useState<Smart['sort']>(old?.sort ?? 'title');
  const [limit, setLimit] = useState(old?.limit ? String(old.limit) : '');
  const [limitBy, setLimitBy] = useState<'songs' | 'minutes'>(old?.limitBy ?? 'songs');
  // Raw text of each number box, so "" or "1" can be typed on the way to "10" without the box jumping back.
  const [typed, setTyped] = useState<Record<number, string>>({});
  // Fields fill from the saved list; if it turns up after the editor opened (a library repaired at start), they fill
  // then, unless something has been typed already.
  const touched = useRef(false);
  const seeded = useRef(old?.id ?? null);
  useEffect(() => {
    if (!old || seeded.current === old.id || touched.current) return;
    seeded.current = old.id;
    setName(old.name); setRules(old.rules); setMatch(old.match); setSort(old.sort); setLimit(old.limit ? String(old.limit) : ''); setLimitBy(old.limitBy ?? 'songs'); setTyped({});
  }, [old]);
  const saving = useRef(false); // a second tap on Save before the screen closes makes no second list

  const lim = parseWhole(limit);
  const draft: Smart = { id: old?.id ?? '', name, rules, match, sort, limit: lim && lim > 0 ? Math.floor(lim) : null, limitBy };
  // Lists a "Playlist is / is not" rule may point at: every playlist, and every smart playlist that doesn't lead back here.
  const lists = useMemo(() => [
    ...[...playlists].sort((a, b) => a.name.localeCompare(b.name)).map(p => ({ id: p.id, name: p.name })),
    ...smart.filter(x => !old || !pointsAt(smart, x.id, old.id)).map(x => ({ id: x.id, name: `${x.name} (smart)` })),
  ], [playlists, smart, old]);
  const listName = (lid: string) => lists.find(l => l.id === lid)?.name;
  const opened = useClock(60_000); // "added in the last 7 days" keeps counting while the editor stays open (43g)
  const key = JSON.stringify(draft);
  const count = useMemo(() => runSmart(tracks, draft, opened, Math.random, { playlists, smart }).length, [tracks, key, opened, playlists, smart]); // eslint-disable-line react-hooks/exhaustive-deps

  if (id && !old) return <><Stack.Screen options={{ title: 'Smart playlist' }} /><Missing text="This smart playlist isn't here. It may have been deleted." /></>;
  if (!pro) {
    return <><Stack.Screen options={{ title: 'Smart playlist' }} /><View style={st.screen}><Muted style={st.pad}>{NEEDS_PRO.smart}</Muted>
      <View style={st.pad}><Button label="See Cratebox Pro" onPress={() => router.replace('/pro')} /></View></View></>;
  }

  const put = (i: number, r: Rule) => { touched.current = true; setRules(rs => rs.map((x, j) => (j === i ? r : x))); };
  const drop = (i: number) => { setRules(rs => rs.filter((_, j) => j !== i)); setTyped({}); };
  const pickField = (i: number | null) => menu(i === null ? 'Add a rule' : 'Change the rule', FIELDS.map(([f, label]) => ({
    label, run: () => {
      if (f === 'playlist' && !lists.length) { notify('No playlists yet', 'Make a playlist first, then a rule can include or leave out its songs.'); return; }
      const fresh = defaultRule(f, lists[0]?.id);
      touched.current = true;
      if (i === null) setRules(rs => [...rs, fresh]); else { put(i, fresh); setTyped(({ [i]: _, ...t }) => t); }
    },
  })));
  const pickList = (i: number) => menu('Which playlist?', lists.map(l => ({ label: l.name, run: () => put(i, { ...rules[i], value: l.id } as Rule) })));
  const pickSort = () => menu(draft.limit ? 'Pick songs by' : 'Order', SORTS.map(([v, label]) => ({ label, run: () => { touched.current = true; setSort(v); } })));
  const pickOp = (i: number) => menu('Compare', OPS[rules[i].field].map(([op, label]) => ({ label, run: () => put(i, withOp(rules[i], op)) })));

  function save() {
    if (saving.current) return;
    const problem = (!name.trim() && 'Give the smart playlist a name.') || rules.map(ruleProblem).find(Boolean)
      || (rules.some(r => r.field === 'playlist' && !listName(r.value)) && 'A playlist rule points at a list that was deleted. Pick another list or remove the rule.')
      || (limit.trim() && !(lim && lim > 0 && Number.isInteger(lim)) && 'The limit must be a whole number, or left empty for no limit.');
    if (problem) { notify("Can't save yet", problem); return; }
    const rest = { name, rules, match, sort, limit: draft.limit, limitBy };
    saving.current = true;
    if (attempt(() => saveSmart(old ? { ...rest, id: old.id } : rest))) router.back();
    else saving.current = false;
  }

  return (
    <>
      <Stack.Screen options={{ title: old ? 'Edit smart playlist' : 'New smart playlist' }} />
      <ScrollView style={st.screen} contentContainerStyle={st.body} keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic">
        <Field value={name} onChangeText={v => { touched.current = true; setName(v); }} placeholder="Name (required)" accessibilityLabel="Name (required)" maxLength={80} />
        {!old && !rules.length ? (
          <View style={{ gap: 6 }}>
            <Muted>Start from one of these, or add your own rules below.</Muted>
            <View style={st.starters}>
              {STARTERS.map(s => (
                <Pressable key={s.name} onPress={() => {
                  touched.current = true;
                  setName(n => n || s.name); setRules(s.rules); setSort(s.sort); setMatch(s.match ?? 'all');
                  setLimit(s.limit ? String(s.limit) : ''); setLimitBy(s.limitBy ?? 'songs');
                }} accessibilityRole="button"
                  style={({ pressed }) => [st.starter, pressed && { opacity: 0.7 }]}><Text style={st.starterText}>{s.name}</Text></Pressable>
              ))}
            </View>
          </View>
        ) : null}

        <H2>Songs that match</H2>
        {rules.length > 1 ? <Segmented<Smart['match']> options={[['all', 'All rules'], ['any', 'Any rule']]} value={match} onChange={setMatch} /> : null}
        {rules.map((r, i) => (
          <View key={i} style={st.rule}>
            <View style={st.ruleTop}>
              <Pressable onPress={() => pickField(i)} accessibilityRole="button" accessibilityHint="Changes what this rule looks at" style={st.pick}>
                <Text style={st.pickText}>{FIELDS.find(f => f[0] === r.field)![1]}</Text><Icon name="chevron.down" size={12} color={c.accent} />
              </Pressable>
              <Pressable onPress={() => pickOp(i)} accessibilityRole="button" disabled={OPS[r.field].length < 2}
                accessibilityState={{ disabled: OPS[r.field].length < 2 }} aria-disabled={OPS[r.field].length < 2} style={st.pick}>
                <Text style={st.pickText}>{OPS[r.field].find(o => o[0] === r.op)?.[1]}</Text>
                {OPS[r.field].length > 1 ? <Icon name="chevron.down" size={12} color={c.accent} /> : null}
              </Pressable>
              <View style={{ flex: 1 }} />
              <IconButton name="xmark" label="Remove this rule" onPress={() => drop(i)} size={16} color={c.muted} />
            </View>
            {r.field === 'playlist' ? (
              <Pressable onPress={() => pickList(i)} accessibilityRole="button" accessibilityLabel="Which playlist" style={[st.pick, { alignSelf: 'flex-start' }]}>
                <Text style={[st.pickText, !listName(r.value) && { color: c.danger }]}>{listName(r.value) ?? 'A deleted list: pick another'}</Text>
                <Icon name="chevron.down" size={12} color={c.accent} />
              </Pressable>
            ) : hasValue(r) ? (
              <View style={st.valueRow}>
                {isText(r) ? (
                  <Field style={{ flex: 1 }} value={String(r.value)} onChangeText={v => put(i, { ...r, value: v } as Rule)} autoCapitalize="none"
                    placeholder={PLACEHOLDER[r.field] ?? ''} accessibilityLabel={`${r.field} text`} />
                ) : (
                  <Field style={{ width: 110 }} keyboardType="number-pad" value={typed[i] ?? String(r.value)} accessibilityLabel={`${r.field} number`}
                    onChangeText={v => { setTyped(t => ({ ...t, [i]: v })); put(i, { ...r, value: parseWhole(v) ?? NaN } as Rule); }} />
                )}
                {unit(r) ? <Muted>{unit(r)}</Muted> : null}
              </View>
            ) : null}
            {ruleProblem(r) && (typed[i] !== undefined || isText(r)) ? <Muted style={{ color: c.danger }}>{ruleProblem(r)}</Muted> : null}
          </View>
        ))}
        <Button label={rules.length ? 'Add another rule' : 'Add a rule'} kind="quiet" onPress={() => pickField(null)} />
        {!rules.length ? <Muted>With no rules, every song is on it.</Muted> : null}

        <H2>Limit</H2>
        <View style={st.valueRow}>
          <Muted>Up to</Muted>
          <Field style={{ width: 110 }} keyboardType="number-pad" value={limit} onChangeText={v => { touched.current = true; setLimit(v); }} placeholder="No limit"
            accessibilityLabel={limitBy === 'minutes' ? 'Most minutes' : 'Most songs'} />
        </View>
        <Segmented<'songs' | 'minutes'> options={[['songs', 'Songs'], ['minutes', 'Minutes']]} value={limitBy} onChange={v => { touched.current = true; setLimitBy(v); }} />
        <H2>{draft.limit ? 'Pick songs by' : 'Order'}</H2>
        <Pressable onPress={pickSort} accessibilityRole="button" accessibilityLabel={`Order: ${sortLabel(sort)}`} style={[st.pick, { alignSelf: 'flex-start' }]}>
          <Text style={st.pickText}>{sortLabel(sort)}</Text><Icon name="chevron.down" size={12} color={c.accent} />
        </Pressable>
        {draft.limit && (sort === 'leastRecent' || sort === 'leastPlays') ? (
          <Muted>The songs you've gone longest without hearing come first, so as you play them, others take their place.</Muted>
        ) : null}
        <Muted style={{ marginTop: S.s }}>{count} {count === 1 ? 'song matches' : 'songs match'} right now. The list keeps itself up to date as you play, rate and add music.</Muted>
      </ScrollView>
    </>
  );
}

const PLACEHOLDER: Partial<Record<Rule['field'], string>> = {
  genre: 'Jazz', artist: 'Artist name', album: 'Album name', title: 'Live', folder: 'Folder name', format: 'flac, mp3, m4a…',
};

const useSt = themed(c => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  body: { padding: S.m, gap: S.m, paddingBottom: 80, maxWidth: 640, width: '100%', alignSelf: 'center' },
  pad: { padding: S.m },
  starters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  starter: { borderRadius: 18, borderWidth: 1, borderColor: c.line, backgroundColor: c.card, paddingHorizontal: 14, paddingVertical: 9, minHeight: 44, justifyContent: 'center' },
  starterText: { fontFamily: F.sans, fontSize: 15, lineHeight: 20, color: c.text },
  rule: { backgroundColor: c.card, borderRadius: 12, borderWidth: 1, borderColor: c.line, padding: 10, gap: 8 },
  ruleTop: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  pick: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, paddingHorizontal: 8, borderRadius: 8, backgroundColor: c.cardHigh },
  pickText: { fontFamily: F.sans, fontSize: 16, lineHeight: 21, fontWeight: '600', color: c.accent },
  valueRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
}));
