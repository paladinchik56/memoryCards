/**
 * Source of the imported cards (mockup screen 4): pages full screen on dark,
 * swipe or arrows to turn them, the quotes of the cards highlighted. Below:
 * the cards from this page and a strip of page numbers (the badge = how many
 * cards come from that page).
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Alert, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Highlights, importError } from '@/components/import';
import { Icon } from '@/components/ui';
import type { ImportJob, ImportPageFull } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useSettings } from '@/lib/settings';

const BG = '#111111';
const FG = '#f2f2f2';
const MUTED = '#8a8a8f';
const PANEL = '#1c1c1e';

/** Text page with the current card's quote marked. */
function TextPage({ page, quote }: { page: ImportPageFull; quote: string }) {
  const i = quote ? page.text.indexOf(quote) : -1;
  return (
    <ScrollView style={st.textPage} contentContainerStyle={{ padding: 18 }}>
      {page.title ? <Text style={{ color: '#111', fontWeight: '700', fontSize: 17, marginBottom: 8 }}>{page.title}</Text> : null}
      <Text style={{ color: '#222', fontSize: 15, lineHeight: 22 }}>
        {i < 0 ? page.text : (
          <>
            {page.text.slice(0, i)}
            <Text style={{ backgroundColor: 'rgba(255,214,0,0.55)' }}>{quote}</Text>
            {page.text.slice(i + quote.length)}
          </>
        )}
      </Text>
    </ScrollView>
  );
}

export default function ImportSource() {
  const { id, page: startPage, pos } = useLocalSearchParams<{ id: string; page: string; pos?: string }>();
  const { t } = useSettings();
  const { api, auth } = useSession();
  const { width, height } = useWindowDimensions();
  const [pages, setPages] = useState<ImportPageFull[] | null>(null);
  const [job, setJob] = useState<ImportJob | null>(null);
  const [index, setIndex] = useState(0);
  const list = useRef<FlatList<ImportPageFull>>(null);
  const strip = useRef<ComponentRef<typeof ScrollView>>(null);
  const server = auth?.server.replace(/\/+$/, '') ?? '';
  const current = pos != null ? Number(pos) : null;

  useEffect(() => {
    if (!api) return;
    Promise.all([api.importPages(id), api.importJob(id)]).then(([p, j]) => {
      setPages(p);
      setJob(j);
      setIndex(Math.max(0, p.findIndex((x) => String(x.number) === startPage)));
    }).catch((e) => Alert.alert(importError(t, e)));
  }, [api, id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the current page visible in the strip of numbers.
  useEffect(() => { strip.current?.scrollTo({ x: Math.max(0, index * 46 - width / 2 + 40), animated: true }); }, [index, width, pages]);

  const go = (i: number) => {
    if (!pages || i < 0 || i >= pages.length) return;
    setIndex(i);
    list.current?.scrollToIndex({ index: i, animated: true });
  };

  const paged = job?.kind === 'pdf' || job?.kind === 'images';
  const pageHeight = Math.min(height * 0.58, 640);
  const page = pages?.[index];
  const myQuote = useMemo(() => page?.drafts.find((d) => d.position === current)?.quote ?? page?.drafts[0]?.quote ?? '', [page, current]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: BG }} edges={['top', 'bottom']}>
      <View style={st.head}>
        <Pressable onPress={() => router.back()} hitSlop={12}><Icon name="x" size={24} color={FG} /></Pressable>
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Text style={{ color: FG, fontWeight: '600', fontSize: 16 }}>
            {page && pages ? t(paged ? 'imp.pageOf' : 'imp.fragmentOf', { n: page.number, total: pages.length }) : ''}
          </Text>
          <Text style={{ color: MUTED, fontSize: 12 }} numberOfLines={1}>{job?.filename ?? ''}</Text>
        </View>
        <View style={{ width: 24 }} />
      </View>

      {!pages ? <View style={st.center}><ActivityIndicator color={FG} /></View> : (
        <>
          <FlatList
            ref={list} data={pages} horizontal pagingEnabled showsHorizontalScrollIndicator={false}
            keyExtractor={(p) => String(p.number)} initialScrollIndex={index}
            getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
            onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
            style={{ flexGrow: 0 }}
            renderItem={({ item: p }) => {
              const ratio = p.width && p.height ? p.width / p.height : 4 / 3;
              const w = Math.min(width - 24, pageHeight * ratio);
              return (
                <View style={{ width, height: pageHeight, alignItems: 'center', justifyContent: 'center' }}>
                  {p.image ? (
                    <View style={{ width: w, height: w / ratio, backgroundColor: '#fff', borderRadius: 6, overflow: 'hidden' }}>
                      <Image source={{ uri: `${server}/media/${p.image}` }} style={StyleSheet.absoluteFill} resizeMode="stretch" />
                      {p.drafts.map((d, i) => (
                        <Highlights key={d.position} boxes={d.quote_boxes} label={String(i + 1)} dim={current != null && d.position !== current} />
                      ))}
                    </View>
                  ) : <View style={{ width: width - 24, height: pageHeight - 10 }}><TextPage page={p} quote={p === page ? myQuote : p.drafts[0]?.quote ?? ''} /></View>}
                </View>
              );
            }}
          />
          <View style={st.arrows}>
            <Pressable onPress={() => go(index - 1)} style={[st.arrow, { opacity: index === 0 ? 0.3 : 1 }]}><Icon name="chevron-left" size={20} color={FG} /></Pressable>
            <Text style={{ color: MUTED, fontSize: 13 }}>← →</Text>
            <Pressable onPress={() => go(index + 1)} style={[st.arrow, { opacity: index >= pages.length - 1 ? 0.3 : 1 }]}><Icon name="chevron-right" size={20} color={FG} /></Pressable>
          </View>

          <View style={st.panel}>
            <Text style={{ color: MUTED, fontSize: 13, marginBottom: 4 }}>{t('imp.fromPage')}</Text>
            <ScrollView style={{ maxHeight: 150 }}>
              {page?.drafts.length ? page.drafts.map((d, i) => (
                <Pressable
                  key={d.position} style={st.cardRow}
                  onPress={() => (d.position === current ? router.back()
                    : router.navigate({ pathname: '/import/card', params: { id, pos: String(d.position) } }))}
                >
                  <View style={[st.num, d.position === current ? { backgroundColor: FG } : { borderColor: MUTED, borderWidth: 1 }]}>
                    <Text style={{ color: d.position === current ? BG : FG, fontSize: 11, fontWeight: '700' }}>{i + 1}</Text>
                  </View>
                  <Text style={{ color: FG, flex: 1, fontSize: 15, fontWeight: d.position === current ? '700' : '400' }} numberOfLines={1}>{d.question}</Text>
                  <Text style={{ color: MUTED, fontSize: 12 }}>{d.position === current ? t('imp.opened') : '›'}</Text>
                </Pressable>
              )) : <Text style={{ color: MUTED, fontSize: 14, paddingVertical: 8 }}>{t('imp.noCardsHere')}</Text>}
            </ScrollView>
            <ScrollView ref={strip} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingTop: 12 }}>
              {pages.map((p, i) => (
                <Pressable key={p.number} onPress={() => go(i)} style={[st.thumb, i === index ? { borderColor: FG, borderWidth: 2 } : null]}>
                  <Text style={{ color: p.drafts.length ? FG : MUTED, fontSize: 12, fontWeight: p.drafts.length ? '700' : '400' }}>{p.number}</Text>
                  {p.drafts.length ? <View style={st.badge}><Text style={{ color: BG, fontSize: 9, fontWeight: '700' }}>{p.drafts.length}</Text></View> : null}
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </>
      )}
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, height: 56 },
  textPage: { flex: 1, backgroundColor: '#fafaf7', borderRadius: 8 },
  arrows: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 22, paddingVertical: 10 },
  arrow: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: '#444', alignItems: 'center', justifyContent: 'center' },
  panel: { flex: 1, justifyContent: 'space-between', marginHorizontal: 12, marginBottom: 8, backgroundColor: PANEL, borderRadius: 18, padding: 14 },
  cardRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#333' },
  num: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  thumb: { minWidth: 40, height: 34, borderRadius: 8, backgroundColor: '#2a2a2d', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  badge: { position: 'absolute', top: -5, right: -5, minWidth: 15, height: 15, borderRadius: 8, backgroundColor: FG, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 },
});
