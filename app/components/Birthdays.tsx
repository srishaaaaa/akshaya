"use client";

import DateParts from "@/app/components/DateParts";
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Cake, UserPlus, ChevronLeft, ChevronRight, Gift, Pencil, Trash2, Plus, Save, MessageCircle, Download, X, Search } from 'lucide-react';
import {
  fetchBirthdayCustomers,
  saveCustomerBirthday,
  fetchBirthdayOffers,
  saveBirthdayOffer,
  deleteBirthdayOffer,
  fetchBirthdayMessage,
  saveBirthdayMessage,
  type BirthdayCustomer,
  type BirthdayOffer,
} from '@/app/pos/birthdayActions';
import { BRAND_EN, BRAND_PHONE_DISPLAY, BRAND_INSTAGRAM } from '@/lib/brand';
import { whatsappUrl } from '@/lib/whatsapp';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT = MONTHS.map(m => m.slice(0, 3));

const DEFAULT_MESSAGE = `Hi {name}! 🎂 Happy Birthday!

Here's a special treat from {shop}:
🎁 {offer}

Visit us in store or call {phone}.
Follow us on Instagram @{instagram}`;

type Tab = 'upcoming' | 'none';
type Preset = 'today' | 'week' | 'month' | 'all' | 'custom';
type MD = { m: number; d: number }; // m: 1-12

const daysIn = (m: number) => new Date(2024, m, 0).getDate(); // leap year so Feb has 29
const mdKey = ({ m, d }: MD) => m * 100 + d;
const mdOf = (iso: string): MD => ({ m: Number(iso.slice(5, 7)), d: Number(iso.slice(8, 10)) });
const mdFromDate = (dt: Date): MD => ({ m: dt.getMonth() + 1, d: dt.getDate() });

/** Is month/day inside [from, to]? Handles ranges that wrap past New Year. */
const inRange = (x: MD, from: MD, to: MD) => {
  const k = mdKey(x), a = mdKey(from), b = mdKey(to);
  return a <= b ? k >= a && k <= b : k >= a || k <= b;
};

/** Days until the next occurrence of this birthday (0 = today). */
const daysUntil = (x: MD) => {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let next = new Date(now.getFullYear(), x.m - 1, x.d);
  if (next < today) next = new Date(now.getFullYear() + 1, x.m - 1, x.d);
  return Math.round((next.getTime() - today.getTime()) / 86400000);
};

const fmtBirthday = (iso: string) => `${Number(iso.slice(8, 10))} ${SHORT[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const turningAge = (iso: string, x: MD) => {
  const year = Number(iso.slice(0, 4));
  if (!year || year < 1900) return null;
  const now = new Date();
  const thisYear = new Date(now.getFullYear(), x.m - 1, x.d) >= new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return (thisYear ? now.getFullYear() : now.getFullYear() + 1) - year;
};

const presetRange = (p: Preset): [MD, MD] | null => {
  const now = new Date();
  if (p === 'today') return [mdFromDate(now), mdFromDate(now)];
  if (p === 'week') {
    const end = new Date(now); end.setDate(end.getDate() + 6);
    return [mdFromDate(now), mdFromDate(end)];
  }
  if (p === 'month') {
    const m = now.getMonth() + 1;
    return [{ m, d: 1 }, { m, d: daysIn(m) }];
  }
  return null;
};

const fillTemplate = (tpl: string, name: string, offer: string) =>
  tpl
    .replace(/\{name\}/g, name || 'there')
    .replace(/\{offer\}/g, offer)
    .replace(/\{shop\}/g, BRAND_EN)
    .replace(/\{phone\}/g, BRAND_PHONE_DISPLAY)
    .replace(/\{instagram\}/g, BRAND_INSTAGRAM);

const selectCls = 'w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/15';
const chip = (on: boolean) =>
  `rounded-xl border px-3 py-1.5 text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer ${on ? 'border-[#1D4ED8] bg-[#1D4ED8] text-white' : 'border-black/10 bg-white text-black hover:bg-[#1E3A8A]/5'}`;

/** Range filter: preset pills plus an optional custom From / To (month + day). */
function RangePicker({ preset, setPreset, from, setFrom, to, setTo }: {
  preset: Preset; setPreset: (p: Preset) => void;
  from: Partial<MD>; setFrom: (v: Partial<MD>) => void;
  to: Partial<MD>; setTo: (v: Partial<MD>) => void;
}) {
  const miniSel = 'rounded-lg border border-black/10 bg-white px-2 py-1.5 text-[11px] font-bold text-black outline-none focus:border-[#2F6FED] cursor-pointer';
  const sel = (label: string, v: Partial<MD>, set: (v: Partial<MD>) => void) => (
    <label className="flex items-center gap-1.5">
      <span className="text-[9px] font-black uppercase tracking-wider text-black">{label}:</span>
      <select className={miniSel} value={v.m ?? ''} onChange={e => { setPreset('custom'); set({ m: Number(e.target.value) || undefined, d: v.d && e.target.value && v.d > daysIn(Number(e.target.value)) ? undefined : v.d }); }}>
        <option value="">Month</option>
        {SHORT.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
      </select>
      <select className={miniSel} value={v.d ?? ''} onChange={e => { setPreset('custom'); set({ ...v, d: Number(e.target.value) || undefined }); }}>
        <option value="">Day</option>
        {Array.from({ length: v.m ? daysIn(v.m) : 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
      </select>
    </label>
  );
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <div className="flex flex-wrap items-center gap-0.5 rounded-2xl border border-black/10 bg-white p-1.5 shadow-xs">
        <span className="px-2 text-[9px] font-black uppercase tracking-wider text-black">Period:</span>
        {([['today', 'Today'], ['week', 'Next 7 Days'], ['month', 'This Month'], ['all', 'All']] as [Preset, string][]).map(([k, l]) => (
          <button key={k} onClick={() => { setPreset(k); setFrom({}); setTo({}); }}
            className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${preset === k ? 'bg-[#1D4ED8] text-white shadow-sm' : 'text-black hover:bg-[#1E3A8A]/5'}`}>
            {l}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-black/10 bg-white px-3 py-1.5 shadow-xs">
        {sel('From', from, setFrom)}
        {sel('To', to, setTo)}
      </div>
    </div>
  );
}

export default function Birthdays({ channel = "retail" }: { channel?: "retail" | "wholesale" }) {
  const [tab, setTab] = useState<Tab>('upcoming');
  const [customers, setCustomers] = useState<BirthdayCustomer[]>([]);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);

  // range filter (shared)
  const [preset, setPreset] = useState<Preset>('today');
  const [from, setFrom] = useState<Partial<MD>>({});
  const [to, setTo] = useState<Partial<MD>>({});

  // calendar
  const now = new Date();
  const [calMonth, setCalMonth] = useState(now.getMonth() + 1);
  const [pickedDay, setPickedDay] = useState<MD | null>(null);

  // offers & message
  const [offers, setOffers] = useState<BirthdayOffer[]>([]);
  const [offerId, setOfferId] = useState<number | null>(null);
  const [offerEdit, setOfferEdit] = useState<{ id: number | null; label: string } | null>(null);
  const [message, setMessage] = useState(DEFAULT_MESSAGE);
  const [savedMessage, setSavedMessage] = useState(DEFAULT_MESSAGE);
  const [notice, setNotice] = useState('');

  // customer modal
  const [modal, setModal] = useState<{ phone: string; name: string; birthDate: string; lockPhone: boolean } | null>(null);
  const [modalError, setModalError] = useState('');
  const [noneSearch, setNoneSearch] = useState('');

  const flash = (msg: string) => { setNotice(msg); setTimeout(() => setNotice(''), 3500); };

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    const res = await fetchBirthdayCustomers(channel);
    setCustomers(res.customers);
    setLoadError(res.error || '');
    setLoading(false);
  }, [channel]);

  const loadOffers = useCallback(async () => {
    const list = await fetchBirthdayOffers(channel);
    setOffers(list);
    setOfferId(cur => (cur && list.some(o => o.id === cur) ? cur : list[0]?.id ?? null));
  }, [channel]);

  useEffect(() => {
    void loadCustomers();
    void loadOffers();
    fetchBirthdayMessage(channel).then(m => { if (m) { setMessage(m); setSavedMessage(m); } });
  }, [loadCustomers, loadOffers, channel]);

  const withBirthday = useMemo(() => customers.filter(c => c.birth_date), [customers]);
  const withoutBirthday = useMemo(
    () => customers.filter(c => !c.birth_date && c.orders > 0)
      .sort((a, b) => String(b.last_purchase || '').localeCompare(String(a.last_purchase || ''))),
    [customers],
  );

  /** Active range: a picked calendar day wins, then custom From/To, then a preset. */
  const activeRange = useMemo((): [MD, MD] | null => {
    if (tab === 'upcoming' && pickedDay) return [pickedDay, pickedDay];
    if (preset === 'custom') {
      if (!from.m) return null;
      const f: MD = { m: from.m, d: from.d ?? 1 };
      const tm = to.m ?? from.m;
      const t: MD = { m: tm, d: to.d ?? (to.m ? daysIn(tm) : from.d ?? daysIn(tm)) };
      return [f, t];
    }
    return presetRange(preset);
  }, [tab, pickedDay, preset, from, to]);

  const matches = useMemo(() => {
    const list = activeRange ? withBirthday.filter(c => inRange(mdOf(c.birth_date!), activeRange[0], activeRange[1])) : withBirthday;
    return [...list].sort((a, b) => daysUntil(mdOf(a.birth_date!)) - daysUntil(mdOf(b.birth_date!)));
  }, [withBirthday, activeRange]);

  const birthdaysByDay = useMemo(() => {
    const set = new Set<number>();
    withBirthday.forEach(c => { const x = mdOf(c.birth_date!); if (x.m === calMonth) set.add(x.d); });
    return set;
  }, [withBirthday, calMonth]);

  const currentOffer = offers.find(o => o.id === offerId)?.label || '';

  const sendOffer = (c: BirthdayCustomer) => {
    const text = fillTemplate(message, c.name, currentOffer);
    window.open(whatsappUrl(c.phone, text), '_blank', 'noopener');
  };

  const saveOffer = async () => {
    if (!offerEdit) return;
    const res = await saveBirthdayOffer(offerEdit.label, offerEdit.id, channel);
    if (!res.success) return flash(res.error || 'Failed to save offer');
    setOfferEdit(null);
    await loadOffers();
  };

  const removeOffer = async () => {
    if (!offerId || !window.confirm(`Delete offer "${currentOffer}"?`)) return;
    const res = await deleteBirthdayOffer(offerId);
    if (!res.success) return flash(res.error || 'Failed to delete offer');
    await loadOffers();
  };

  const saveMsg = async () => {
    const res = await saveBirthdayMessage(message, channel);
    if (!res.success) return flash(res.error || 'Failed to save message');
    setSavedMessage(message);
    flash('Message saved');
  };

  const saveModal = async () => {
    if (!modal) return;
    if (modal.phone.replace(/\D/g, '').length < 10) return setModalError('Enter a valid 10-digit mobile number');
    if (!modal.birthDate) return setModalError('Pick the birthday');
    const res = await saveCustomerBirthday({ phone: modal.phone, name: modal.name, birthDate: modal.birthDate });
    if (!res.success) return setModalError(res.error || 'Failed to save');
    setModal(null);
    await loadCustomers();
  };

  const openModal = (c?: BirthdayCustomer) => {
    setModalError('');
    setModal(c
      ? { phone: c.phone, name: c.name, birthDate: c.birth_date?.slice(0, 10) || '', lockPhone: true }
      : { phone: '', name: '', birthDate: '', lockPhone: false });
  };

  const exportCsv = () => {
    const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const rows = [['Name', 'Mobile', 'Birthday', 'Days Until', 'Bills'],
      ...matches.map(c => [c.name, c.phone, fmtBirthday(c.birth_date!), daysUntil(mdOf(c.birth_date!)), c.orders])];
    const url = URL.createObjectURL(new Blob(['﻿' + rows.map(r => r.map(esc).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'birthdays.csv'; a.click(); URL.revokeObjectURL(url);
  };

  const firstWeekday = new Date(now.getFullYear(), calMonth - 1, 1).getDay(); // 0 = Sun
  const todayMD = mdFromDate(now);

  const stats = useMemo(() => {
    const left = withBirthday.map(c => daysUntil(mdOf(c.birth_date!)));
    return {
      today: left.filter(d => d === 0).length,
      week: left.filter(d => d <= 6).length,
      month: withBirthday.filter(c => mdOf(c.birth_date!).m === todayMD.m).length,
      missing: withoutBirthday.length,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [withBirthday, withoutBirthday]);

  const initials = (name: string) =>
    (name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('') || '?';

  const CustomerRow = ({ c }: { c: BirthdayCustomer }) => {
    const x = mdOf(c.birth_date!);
    const dLeft = daysUntil(x);
    const age = turningAge(c.birth_date!, x);
    const isToday = dLeft === 0;
    return (
      <div className={`flex items-center gap-3 px-5 py-3.5 ${isToday ? 'bg-gradient-to-r from-[#2F6FED]/10 to-transparent' : 'hover:bg-[#F7F9FE]'}`}>
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-black ${isToday ? 'bg-gradient-to-br from-[#DCE7FD] via-[#2F6FED] to-[#1D4ED8] text-black' : 'bg-[#1D4ED8] text-white'}`}>
          {initials(c.name)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <p className="min-w-0 truncate text-sm font-black text-black">{c.name || 'Unnamed customer'}</p>
            <span className={`shrink-0 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider ${
              isToday ? 'border-[#1D4ED8] bg-[#1D4ED8] text-white' : dLeft <= 7 ? 'border-[#F59E0B]/40 bg-[#FEF3C7] text-[#92400E]' : 'border-black/10 bg-white text-black/60'
            }`}>
              {isToday ? 'Today' : dLeft === 1 ? 'Tomorrow' : `In ${dLeft} days`}
            </span>
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold text-black/55">
            <span className="font-mono font-bold text-black/65">{c.phone}</span>
            <span className="text-black/20">•</span>
            <span className="whitespace-nowrap font-black text-black">🎂 {fmtBirthday(c.birth_date!)}</span>
            <span className="text-black/20">•</span>
            <span className="whitespace-nowrap">{age ? `Turns ${age}` : 'Age not known'} · {c.orders} bill{c.orders === 1 ? '' : 's'}</span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button onClick={() => openModal(c)} title="Edit birthday" className="flex h-8 w-8 items-center justify-center rounded-lg border border-black/10 bg-white text-black transition-colors hover:bg-[#1D4ED8] hover:text-white cursor-pointer">
            <Pencil size={13} />
          </button>
          <button onClick={() => sendOffer(c)} disabled={!currentOffer} title={currentOffer ? 'Send the birthday offer on WhatsApp' : 'Add an offer first'}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#10B981] px-3 text-[10px] font-black uppercase tracking-wider text-white transition-colors hover:bg-[#059669] disabled:opacity-40 cursor-pointer">
            <MessageCircle size={13} /> Wish
          </button>
        </div>
      </div>
    );
  };

  const statCards = [
    { label: "Today's Birthdays", value: stats.today, sub: 'Celebrate them today', Icon: Cake, tile: 'bg-[#2F6FED]/15 text-[#1E3A8A]' },
    { label: 'Next 7 Days', value: stats.week, sub: 'Coming up this week', Icon: Gift, tile: 'bg-[#DBEAFE] text-[#2563EB]' },
    { label: `In ${MONTHS[todayMD.m - 1]}`, value: stats.month, sub: 'Birthdays this month', Icon: MessageCircle, tile: 'bg-[#DCFCE7] text-[#16A34A]' },
    { label: 'Missing Birthday', value: stats.missing, sub: 'Customers to update', Icon: UserPlus, tile: 'bg-[#FEE2E2] text-[#DC2626]' },
  ];

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-5 pb-8 animate-in fade-in duration-200">
      {/* HERO */}
      <div>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <div>
              <h2 className="text-[28px] font-black text-black tracking-tight leading-tight">Birthday Celebrations</h2>
              <p className="text-xs text-black/70 font-semibold mt-1">Never miss a birthday. Send a personal offer on WhatsApp in one tap.</p>
            </div>
          </div>
          <button onClick={() => openModal()} className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#1D4ED8] bg-[#1D4ED8] px-5 py-2 text-[11px] font-black uppercase tracking-wider text-white shadow-sm transition-all hover:bg-[#1E3A8A] hover:border-[#1E3A8A] active:scale-95 cursor-pointer">
            <UserPlus size={16} /> Add Customer
          </button>
        </div>
      </div>

      {/* STATS */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {statCards.map(c => (
          <div key={c.label} className="flex items-center justify-between rounded-2xl border border-black/10 bg-white px-4 py-4 shadow-sm">
            <div>
              <p className="text-[10px] font-black uppercase tracking-wider text-[#1D4ED8]">{c.label}</p>
              <p className="mt-1.5 text-xl font-black text-black">{c.value}</p>
              <p className="text-[10px] font-semibold text-black/50">{c.sub}</p>
            </div>
            <div className={`flex h-10 w-10 items-center justify-center rounded-lg border border-black/5 ${c.tile}`}><c.Icon size={18} /></div>
          </div>
        ))}
      </div>

      {/* TABS */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-0.5 rounded-2xl border border-black/10 bg-white p-1.5 shadow-xs">
          <span className="px-2 text-[9px] font-black uppercase tracking-wider text-black">View:</span>
          {([['upcoming', 'Birthdays'], ['none', `No Birthday (${withoutBirthday.length})`]] as [Tab, string][]).map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)}
              className={`whitespace-nowrap rounded-xl px-3.5 py-1.5 text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${tab === k ? 'bg-[#1D4ED8] text-white shadow-sm' : 'text-black hover:bg-[#1E3A8A]/5'}`}>
              {l}
            </button>
          ))}
        </div>
        {tab === 'upcoming' && (
          <RangePicker preset={pickedDay ? 'custom' : preset} setPreset={p => { setPickedDay(null); setPreset(p); }} from={from} setFrom={setFrom} to={to} setTo={setTo} />
        )}
      </div>

      {loadError && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-800">{loadError}</div>}
      {notice && <div className="rounded-xl border border-[#2F6FED]/40 bg-[#2F6FED]/10 px-4 py-2.5 text-xs font-bold text-[#1E3A8A]">{notice}</div>}

      {tab === 'upcoming' && (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[300px_minmax(0,1fr)_360px]">
          {/* CALENDAR */}
          <div className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-[#2F6FED]/40 bg-gradient-to-r from-[#EEF4FF] via-white to-[#EEF4FF] px-4 py-3">
              <button onClick={() => setCalMonth(m => (m === 1 ? 12 : m - 1))} aria-label="Previous month" className="flex h-8 w-8 items-center justify-center rounded-lg text-[#1E3A8A] transition-colors hover:bg-[#2F6FED]/20 cursor-pointer"><ChevronLeft size={16} /></button>
              <div className="text-center">
                <p className="text-sm font-black tracking-wide text-black">{MONTHS[calMonth - 1]}</p>
                <p className="text-[9px] font-black uppercase tracking-[0.25em] text-[#1D4ED8]">{birthdaysByDay.size} birthday day{birthdaysByDay.size === 1 ? '' : 's'}</p>
              </div>
              <button onClick={() => setCalMonth(m => (m === 12 ? 1 : m + 1))} aria-label="Next month" className="flex h-8 w-8 items-center justify-center rounded-lg text-[#1E3A8A] transition-colors hover:bg-[#2F6FED]/20 cursor-pointer"><ChevronRight size={16} /></button>
            </div>
            <div className="p-4">
              <div className="grid grid-cols-7 gap-1 text-center">
                {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} className="pb-1 text-[9px] font-black uppercase text-black/40">{d}</span>)}
                {Array.from({ length: firstWeekday }, (_, i) => <span key={`b${i}`} />)}
                {Array.from({ length: daysIn(calMonth) }, (_, i) => {
                  const d = i + 1;
                  const picked = pickedDay?.m === calMonth && pickedDay.d === d;
                  const isToday = todayMD.m === calMonth && todayMD.d === d;
                  const has = birthdaysByDay.has(d);
                  return (
                    <button key={d} onClick={() => setPickedDay(picked ? null : { m: calMonth, d })}
                      className={`relative aspect-square rounded-lg text-xs font-black transition-colors cursor-pointer ${
                        picked ? 'bg-[#1D4ED8] text-white shadow-sm'
                          : isToday ? 'bg-[#1D4ED8] text-white'
                          : has ? 'bg-[#2F6FED]/15 text-[#1E3A8A] hover:bg-[#2F6FED]/25'
                          : 'text-black hover:bg-black/5'
                      }`}>
                      {d}
                      {has && <span className={`absolute bottom-1 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full ${picked || isToday ? 'bg-white' : 'bg-[#1D4ED8]'}`} />}
                    </button>
                  );
                })}
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-black/10 pt-3">
                <p className="flex items-center gap-1.5 text-[10px] font-semibold text-black/50"><span className="h-2 w-2 rounded-sm bg-[#2F6FED]/40" /> Has birthdays</p>
                <button onClick={() => { setCalMonth(todayMD.m); setPickedDay(todayMD); }} className="rounded-lg border border-black/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider hover:bg-[#1D4ED8] hover:text-white transition-colors cursor-pointer">Today</button>
              </div>
            </div>
          </div>

          {/* LIST */}
          <div className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/10 px-5 py-4">
              <div>
                <h3 className="text-base font-black text-black">Birthdays <span className="ml-1 rounded-full bg-[#1D4ED8] px-2 py-0.5 text-[10px] font-black text-white">{matches.length}</span></h3>
                <p className="mt-0.5 text-[11px] font-medium text-black/60">
                  {pickedDay ? `Showing ${pickedDay.d} ${MONTHS[pickedDay.m - 1]}` : 'Pick a day on the calendar or a period above'}
                </p>
              </div>
              <button onClick={exportCsv} disabled={matches.length === 0}
                className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#1D4ED8] bg-white px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-[#1D4ED8] transition-colors hover:bg-[#1D4ED8]/10 disabled:opacity-40 cursor-pointer">
                <Download size={13} /> Export CSV
              </button>
            </div>
            <div className="max-h-[34rem] divide-y divide-black/5 overflow-y-auto">
              {matches.map(c => <CustomerRow key={c.phone} c={c} />)}
              {matches.length === 0 && (
                <div className="flex flex-col items-center px-5 py-14 text-center">
                  <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#2F6FED]/10 text-[#1D4ED8]"><Cake size={24} /></span>
                  <p className="text-sm font-black text-black">{loading ? 'Loading…' : 'No birthdays in this period'}</p>
                  {!loading && <p className="mt-1 text-[11px] font-medium text-black/50">Try another day or period, or add a customer&apos;s birthday.</p>}
                </div>
              )}
            </div>
          </div>

          {/* OFFER & MESSAGE */}
          <div className="space-y-4 rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1D4ED8] text-white"><Gift size={18} /></span>
                <div>
                  <h3 className="text-base font-black text-black">Birthday Offer</h3>
                  <p className="mt-0.5 text-[11px] font-medium text-black/60">Sent when you tap &quot;Wish&quot;.</p>
                </div>
              </div>
              <button onClick={() => void saveMsg()} disabled={message === savedMessage}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1D4ED8] px-3 py-2 text-[10px] font-black uppercase tracking-wider text-white transition-colors hover:bg-[#1E3A8A] hover:text-white disabled:bg-gray-100 disabled:text-gray-400 cursor-pointer">
                <Save size={13} /> Save
              </button>
            </div>

            <div>
              <p className="mb-1.5 text-[9px] font-black uppercase tracking-wider text-black">Offer</p>
              {offerEdit ? (
                <div className="flex gap-2">
                  <input autoFocus className={selectCls} placeholder="e.g. 15% off on shirts" value={offerEdit.label}
                    onChange={e => setOfferEdit({ ...offerEdit, label: e.target.value })}
                    onKeyDown={e => { if (e.key === 'Enter') void saveOffer(); }} />
                  <button onClick={() => void saveOffer()} className="rounded-xl bg-[#1D4ED8] px-3 text-[10px] font-black uppercase tracking-wider text-white hover:bg-[#1E3A8A] hover:text-white cursor-pointer">Save</button>
                  <button onClick={() => setOfferEdit(null)} aria-label="Cancel" className="rounded-xl border border-black/10 px-2.5 text-black/60 hover:bg-black/5 cursor-pointer"><X size={15} /></button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <select className={`${selectCls} cursor-pointer`} value={offerId ?? ''} onChange={e => setOfferId(Number(e.target.value) || null)}>
                    {offers.length === 0 && <option value="">No offers yet. Add one</option>}
                    {offers.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                  <button onClick={() => offerId && setOfferEdit({ id: offerId, label: currentOffer })} disabled={!offerId} title="Edit offer"
                    className="rounded-xl border border-black/10 px-2.5 text-black hover:bg-black/5 disabled:opacity-40 cursor-pointer"><Pencil size={14} /></button>
                  <button onClick={() => void removeOffer()} disabled={!offerId} title="Delete offer"
                    className="rounded-xl border border-[#DC2626]/20 bg-[#DC2626]/5 px-2.5 text-[#DC2626] hover:bg-[#DC2626]/10 disabled:opacity-40 cursor-pointer"><Trash2 size={14} /></button>
                </div>
              )}
              {!offerEdit && (
                <button onClick={() => setOfferEdit({ id: null, label: '' })}
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#1D4ED8]/50 py-2 text-[10px] font-black uppercase tracking-wider text-[#1D4ED8] hover:bg-[#1D4ED8]/5 cursor-pointer">
                  <Plus size={13} /> Add Offer
                </button>
              )}
            </div>

            <div>
              <p className="mb-1.5 text-[9px] font-black uppercase tracking-wider text-black">Message</p>
              <textarea rows={6} className={`${selectCls} font-medium leading-relaxed`} value={message} onChange={e => setMessage(e.target.value)} />
              <p className="mt-1 text-[10px] font-medium text-black/50">
                Use <b>{'{name}'}</b>, <b>{'{offer}'}</b>, <b>{'{shop}'}</b>, <b>{'{phone}'}</b>, <b>{'{instagram}'}</b>.
              </p>
            </div>

            <div className="rounded-xl bg-[#ECE5DD] p-3">
              <p className="mb-2 text-[9px] font-black uppercase tracking-wider text-black/60">WhatsApp Preview</p>
              <div className="ml-auto max-w-[92%] rounded-xl rounded-tr-sm bg-[#DCF8C6] px-3 py-2 shadow-sm">
                <p className="whitespace-pre-wrap text-[11px] leading-relaxed text-black">{fillTemplate(message, matches[0]?.name || 'Arjun', currentOffer || '(select an offer)')}</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* NO BIRTHDAY TAB */}
      {tab === 'none' && (
        <div className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/10 px-5 py-4">
            <div>
              <h3 className="text-base font-black text-black">Customers without a birthday</h3>
              <p className="mt-0.5 text-[11px] font-medium text-black/60">Add their birthday so you can wish them with an offer.</p>
            </div>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-black/40" />
              <input value={noneSearch} onChange={e => setNoneSearch(e.target.value)} placeholder="Search name or number..."
                className="w-60 rounded-xl border border-black/10 py-2 pl-8 pr-3 text-xs font-semibold outline-none focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/15" />
            </div>
          </div>
          <div className="max-h-[36rem] divide-y divide-black/5 overflow-y-auto">
            {withoutBirthday
              .filter(c => !noneSearch.trim() || `${c.name} ${c.phone}`.toLowerCase().includes(noneSearch.trim().toLowerCase()))
              .map(c => (
                <div key={c.phone} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-[#F7F9FE]">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/5 text-xs font-black text-black/60">{initials(c.name)}</span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-black text-black">{c.name || 'Unnamed customer'}</p>
                      <p className="text-[11px] font-semibold text-black/50">
                        <span className="font-mono">{c.phone}</span> · {c.orders} bill{c.orders === 1 ? '' : 's'}
                        {c.last_purchase ? ` · last ${new Date(c.last_purchase).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}` : ''}
                      </p>
                    </div>
                  </div>
                  <button onClick={() => openModal(c)} className="inline-flex items-center gap-1.5 rounded-lg border-2 border-[#1D4ED8] px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-[#1D4ED8] hover:bg-[#1D4ED8]/10 cursor-pointer">
                    <Cake size={13} /> Add Birthday
                  </button>
                </div>
              ))}
            {withoutBirthday.length === 0 && (
              <p className="px-5 py-12 text-center text-xs font-bold text-black/50">{loading ? 'Loading…' : 'Every customer who has bought has a birthday saved.'}</p>
            )}
          </div>
        </div>
      )}

      {/* ADD / EDIT CUSTOMER MODAL */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={() => setModal(null)}>
          <div className="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-[#2F6FED]/40 bg-gradient-to-br from-[#EEF4FF] via-white to-[#DCE7FD] px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#DCE7FD] via-[#2F6FED] to-[#1D4ED8] text-black"><Cake size={17} /></span>
                <h3 className="text-base font-black text-black">{modal.lockPhone ? 'Customer Birthday' : 'Add Customer'}</h3>
              </div>
              <button onClick={() => setModal(null)} aria-label="Close" className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#1D4ED8] hover:border-[#1D4ED8] hover:text-white transition-colors cursor-pointer"><X size={16} /></button>
            </div>
            <div className="space-y-4 p-5">
              <div>
                <p className="mb-1.5 text-[9px] font-black uppercase tracking-wider text-black">Customer Name</p>
                <input className={selectCls} value={modal.name} placeholder="Name" onChange={e => setModal({ ...modal, name: e.target.value })} />
              </div>
              <div>
                <p className="mb-1.5 text-[9px] font-black uppercase tracking-wider text-black">Mobile Number (WhatsApp)</p>
                <input className={`${selectCls} disabled:bg-gray-50`} type="tel" inputMode="numeric" maxLength={10} disabled={modal.lockPhone}
                  value={modal.phone} placeholder="10-digit number"
                  onChange={e => setModal({ ...modal, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} />
              </div>
              <div>
                <p className="mb-1.5 text-[9px] font-black uppercase tracking-wider text-black">Birthday</p>
                <DateParts className={selectCls} max={new Date().toISOString().slice(0, 10)}
                  value={modal.birthDate} onChange={(v: string) => setModal({ ...modal, birthDate: v })} />
              </div>
              {modalError && <p className="text-xs font-bold text-red-600">{modalError}</p>}
              <button onClick={() => void saveModal()} className="w-full rounded-xl bg-gradient-to-r from-[#1D4ED8] via-[#2F6FED] to-[#1D4ED8] py-3 text-[11px] font-black uppercase tracking-wider text-black hover:brightness-110 cursor-pointer">
                Save Birthday
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
