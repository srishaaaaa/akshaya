"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AtSign, RotateCcw, Save, Store, Sparkles, Check, Phone, Mail, MapPin, QrCode, Palette, Upload, Receipt, KeyRound, Eye, EyeOff, Bell, Volume2 } from 'lucide-react';
import {
  BRAND_ADDRESS,
  BRAND_EMAIL,
  BRAND_EN,
  BRAND_INSTAGRAM,
  BRAND_LOGO,
  BRAND_OWNER_NAME,
  BRAND_PHONE_DISPLAY,
  BRAND_SUBTITLE,
  DEFAULT_SHOP_PROFILE,
  toInstagramLink,
  applyShopProfile,
  profileFromSettings,
  DEFAULT_UPI_MESSAGE,
} from '@/lib/brand';
import { buildPayPageLink, buildUpiLink, clampQrMinutes, DEFAULT_QR_MINUTES, fillUpiMessage, getQrMinutes, isValidUpiId, newPaymentNote, setQrMinutes, siteBaseUrl } from '@/lib/upi';
import QRCode from 'qrcode';
import { changePasscode, fetchStoreSettings, saveShopPrefs, saveStoreSettings } from '@/app/pos/actions';
import { getPrefs, prefsFromRow, savePrefsLocal, type TaxMode } from '@/lib/shopPrefs';
import { applyShopTheme, CARD_COLOR_OPTIONS, DEFAULT_CARD_COLOR, isValidHex, normalizeHex, shadeHex } from '@/lib/shopTheme';

type FormState = {
  logoUrl: string;
  ownerName: string;
  name: string;
  businessType: string;
  phone: string;
  shopContact: string;
  email: string;
  address: string;
  instagramId: string;
  cardColor: string;
  upiId: string;
  upiPayeeName: string;
  gpayNumber: string;
  upiMessage: string;
  qrMinutes: string;
  gstDefault: boolean;
  taxMode: TaxMode;
  gstRate: string;
  lowStockAlarm: boolean;
  alarmSound: boolean;
  defaultStockLimit: string;
};

const toForm = (settings: any): FormState => ({
  logoUrl: settings?.logo_url || settings?.logoUrl || BRAND_LOGO,
  ownerName: settings?.owner_name || settings?.ownerName || DEFAULT_SHOP_PROFILE.ownerName,
  name: settings?.name || DEFAULT_SHOP_PROFILE.name,
  businessType: settings?.business_type || settings?.businessType || DEFAULT_SHOP_PROFILE.businessType,
  phone: settings?.phone || DEFAULT_SHOP_PROFILE.phone,
  shopContact: settings?.shop_contact || settings?.shopContact || settings?.phone || DEFAULT_SHOP_PROFILE.shopContact,
  email: settings?.email || DEFAULT_SHOP_PROFILE.email,
  address: settings?.address || DEFAULT_SHOP_PROFILE.address,
  instagramId: settings?.instagram_id || settings?.instagramId || DEFAULT_SHOP_PROFILE.instagramId,
  cardColor: settings?.card_color || settings?.cardColor || '#002A9A',
  upiId: settings?.upi_id ?? DEFAULT_SHOP_PROFILE.upiId,
  upiPayeeName: settings?.upi_payee_name || DEFAULT_SHOP_PROFILE.upiPayeeName || settings?.name || DEFAULT_SHOP_PROFILE.name,
  gpayNumber: settings?.gpay_number || settings?.phone || DEFAULT_SHOP_PROFILE.gpayNumber,
  upiMessage: settings?.upi_message || DEFAULT_UPI_MESSAGE,
  qrMinutes: String(DEFAULT_QR_MINUTES),
  ...(() => {
    const p = prefsFromRow(settings, getPrefs());
    return { gstDefault: p.gstDefault, taxMode: p.taxMode, gstRate: String(p.gstRate), lowStockAlarm: p.lowStockAlarm, alarmSound: p.alarmSound, defaultStockLimit: String(p.defaultStockLimit) };
  })(),
});

/** Shrinks an uploaded logo to a small PNG data URL so it can be stored in the settings row. */
const fileToLogoDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the image'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('That file is not a valid image'));
      img.onload = () => {
        const max = 384;
        const ratio = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * ratio));
        canvas.height = Math.max(1, Math.round(img.height * ratio));
        canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/png'));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });

const digitsOf = (value: string) => value.replace(/\D/g, '');

const SectionTitle = ({ icon, title, hint }: { icon: React.ReactNode; title: string; hint?: string }) => (
  <div className="mb-4 flex items-start gap-2.5">
    <span className="mt-0.5 text-shop">{icon}</span>
    <div>
      <h3 className="text-base font-black text-black">{title}</h3>
      {hint && <p className="mt-0.5 text-[11px] font-medium text-black/60">{hint}</p>}
    </div>
  </div>
);

/** Passcode box with a show/hide eye button. */
function PasswordInput({ value, onChange, autoComplete }: { value: string; onChange: (v: string) => void; autoComplete: string }) {
  const [show, setShow] = useState(false);
  return (
    <span className="relative block">
      <input
        type={show ? 'text' : 'password'}
        autoComplete={autoComplete}
        className="w-full rounded-xl border border-black/10 bg-white py-2.5 pl-3 pr-10 text-xs font-semibold text-black outline-none transition-colors focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/25"
        value={value}
        onChange={e => onChange(e.target.value)}
      />
      <button
        type="button"
        onClick={e => { e.preventDefault(); setShow(v => !v); }}
        aria-label={show ? 'Hide passcode' : 'Show passcode'}
        title={show ? 'Hide passcode' : 'Show passcode'}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-lg text-black/50 transition-colors hover:bg-black/5 hover:text-black cursor-pointer"
      >
        {show ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </span>
  );
}

const Field = ({ label, children, error }: { label: string; children: React.ReactNode; error?: string }) => (
  <label className="block">
    <span className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black">{label}</span>
    {children}
    {error && <span className="mt-1 block text-xs font-bold text-red-600">{error}</span>}
  </label>
);

interface StoreSettingsProps {
  productsCount?: number;
  categoriesList?: { name: string; count: number }[];
}

/** Counter QR preview, like the one shown at billing (test amount of ₹100). */
function UpiQrPreview({ upiId, payee, gpay, minutes }: { upiId: string; payee: string; gpay: string; minutes: number }) {
  const lifetime = clampQrMinutes(minutes) * 60;
  const [note, setNote] = useState(newPaymentNote);
  const [left, setLeft] = useState(lifetime);
  const [qr, setQr] = useState('');
  const ok = isValidUpiId(upiId);

  useEffect(() => {
    setNote(newPaymentNote());
    setLeft(lifetime);
  }, [lifetime]);

  useEffect(() => {
    const t = setInterval(() => {
      setLeft(s => {
        if (s <= 1) {
          setNote(newPaymentNote());
          return lifetime;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [lifetime]);

  useEffect(() => {
    if (!ok) { setQr(''); return; }
    let cancelled = false;
    QRCode.toDataURL(buildUpiLink({ upiId, payee, amount: 100, note }), { margin: 1, width: 360, errorCorrectionLevel: 'M' })
      .then(url => { if (!cancelled) setQr(url); })
      .catch(() => { if (!cancelled) setQr(''); });
    return () => { cancelled = true; };
  }, [ok, upiId, payee, note]);

  if (!ok) {
    return (
      <div className="rounded-2xl border border-dashed border-gray-300 bg-[#EAF0FA] p-6 text-center text-xs font-semibold text-gray-500">
        Enter a valid UPI ID to see the counter QR preview.
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-black/10 bg-[#EAF0FA] p-6 text-center">
      <div className="rounded-2xl border border-black/10 bg-white p-3 shadow-sm">
        {qr ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={qr} alt="UPI QR preview" className="h-44 w-44" />
        ) : (
          <div className="flex h-44 w-44 items-center justify-center text-[10px] font-bold text-gray-400">Making QR…</div>
        )}
      </div>
      <p className="text-base font-black text-black">Scan to pay ₹100</p>
      <p className="text-xs text-gray-700">Ask the customer to scan this with any UPI app.</p>
      <p className="text-xs text-gray-700">
        New QR in <b className="text-black">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</b> · note <span className="font-mono text-[11px]">{note}</span>
      </p>
      <p className="break-all text-xs text-gray-700">Pays to <b className="text-black">{upiId}</b></p>
      {gpay.trim() && <p className="text-xs text-gray-700">Or the customer can pay to the GPay number <b className="text-black">{gpay}</b></p>}
      <p className="text-[11px] text-gray-500">Check your UPI app for the payment, then complete the bill.</p>
    </div>
  );
}

export default function StoreSettings({ productsCount = 221, categoriesList = [], channel = 'retail' }: StoreSettingsProps & { channel?: 'retail' | 'wholesale' }) {
  const [settings, setSettings] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<FormState>(() => toForm(null));
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({});
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    let isMounted = true;
    (async () => {
      setLoading(true);
      try {
        const data = await fetchStoreSettings(channel);
        if (isMounted) {
          if (data) {
            setSettings(data);
            setForm({ ...toForm(data), qrMinutes: String(getQrMinutes()) });
          }
        }
      } catch (err) {
        console.error('Failed to load store settings:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    })();
    return () => { isMounted = false; };
  }, []);

  // Leaving the screen without saving puts the saved colour back.
  const savedColor = useRef<string>(DEFAULT_CARD_COLOR);
  useEffect(() => {
    savedColor.current = normalizeHex(settings?.card_color || '') || DEFAULT_CARD_COLOR;
  }, [settings]);
  useEffect(() => () => applyShopTheme(savedColor.current), []);

  useEffect(() => {
    setForm(prev => ({ ...prev, qrMinutes: String(getQrMinutes()) }));
  }, []);

  const instagramLink = useMemo(() => toInstagramLink(form.instagramId), [form.instagramId]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm(prev => ({ ...prev, [key]: value }));
    setErrors(prev => ({ ...prev, [key]: undefined }));
    setFeedback(null);
  };

  const setColor = (hex: string) => {
    set('cardColor', hex);
    if (isValidHex(hex)) applyShopTheme(normalizeHex(hex)); // live preview
  };

  const handleLogoFile = async (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setFeedback({ type: 'error', message: 'Please choose an image file (PNG, JPG or SVG)' });
      return;
    }
    try {
      set('logoUrl', await fileToLogoDataUrl(file));
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Could not use that image' });
    }
  };

  const handleReset = () => {
    applyShopTheme(toForm(settings).cardColor);
    setForm({ ...toForm(settings), qrMinutes: String(getQrMinutes()) });
    setErrors({});
    setFeedback(null);
  };

  const validate = (): boolean => {
    const errs: Partial<Record<keyof FormState, string>> = {};
    if (!form.ownerName.trim()) errs.ownerName = 'Full name is required';
    if (!form.name.trim()) errs.name = 'Shop name is required';
    const stockLimit = Number(form.defaultStockLimit);
    if (!Number.isInteger(stockLimit) || stockLimit < 0) errs.defaultStockLimit = 'Enter a whole number, 0 or more';

    const pDigits = digitsOf(form.phone);
    if (!pDigits) errs.phone = 'Phone number is required';
    else if (pDigits.length < 10 || pDigits.length > 15) errs.phone = 'Enter a valid 10-digit phone number';

    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.email.trim())) {
      errs.email = 'Enter a valid email address';
    }

    if (!form.address.trim()) errs.address = 'Shop address is required';
    if (!isValidHex(form.cardColor)) errs.cardColor = 'Enter a valid colour, e.g. #002A9A';

    if (form.upiId.trim() && !isValidUpiId(form.upiId)) errs.upiId = 'Enter a valid UPI ID, e.g. 9003281076@okaxis';
    const gDigits = digitsOf(form.gpayNumber);
    if (gDigits && (gDigits.length < 10 || gDigits.length > 15)) errs.gpayNumber = 'Enter a valid 10-digit number';

    const rate = Number(form.gstRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) errs.gstRate = 'Enter a rate from 0 to 100';
    const q = Number(form.qrMinutes);
    if (!Number.isFinite(q) || q < 1 || q > 60) errs.qrMinutes = 'Enter 1 to 60 minutes';

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSave = async () => {
    if (!validate()) {
      setFeedback({ type: 'error', message: 'Please fix the highlighted fields' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const res = await saveStoreSettings({
        name: form.name,
        ownerName: form.ownerName,
        businessType: form.businessType,
        phone: form.phone,
        shopContact: form.shopContact,
        email: form.email,
        address: form.address,
        instagramId: form.instagramId,
        logoUrl: form.logoUrl || BRAND_LOGO,
        cardColor: normalizeHex(form.cardColor) || '#002A9A',
        upiId: form.upiId,
        upiPayeeName: form.upiPayeeName,
        gpayNumber: form.gpayNumber,
        upiMessage: form.upiMessage,
      }, channel);

      if (res.success) {
        setQrMinutes(Number(form.qrMinutes));
        const prefs = {
          gstDefault: form.gstDefault,
          taxMode: form.taxMode,
          gstRate: Number(form.gstRate),
          // Stock alert settings live in Inventory now; keep whatever is set there.
          lowStockAlarm: form.lowStockAlarm,
          alarmSound: form.alarmSound,
          defaultStockLimit: Number(form.defaultStockLimit) || 0,
        };
        savePrefsLocal(prefs); // works on this device straight away
        const prefRes = await saveShopPrefs(prefs);
        if (!prefRes.success) {
          setFeedback({ type: 'error', message: `Profile saved. Billing and alert settings were saved on this device only: ${prefRes.error}` });
          setSaving(false);
          return;
        }
        applyShopTheme(normalizeHex(form.cardColor));
        applyShopProfile(profileFromSettings({ ...form }));
        setSettings((prev: any) => ({ ...(prev || {}), card_color: normalizeHex(form.cardColor), logo_url: form.logoUrl }));
        setFeedback({ type: 'success', message: 'Store profile saved successfully!' });
        setTimeout(() => setFeedback(null), 4000);
      } else {
        setFeedback({ type: 'error', message: res.error || 'Failed to save store settings' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Error saving settings' });
    } finally {
      setSaving(false);
    }
  };

  // Passcodes
  const [pcTarget, setPcTarget] = useState<'staff' | 'admin'>('staff');
  const [pcCurrent, setPcCurrent] = useState('');
  const [pcNew, setPcNew] = useState('');
  const [pcAgain, setPcAgain] = useState('');
  const [pcBusy, setPcBusy] = useState(false);
  const [pcMsg, setPcMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const pcReady = pcCurrent.trim() !== '' && pcNew.length >= 4 && !/\s/.test(pcNew) && pcNew === pcAgain;

  const handleChangePasscode = async () => {
    if (!pcReady || pcBusy) return;
    setPcBusy(true);
    setPcMsg(null);
    try {
      const res = await changePasscode(pcTarget, pcCurrent, pcNew);
      if (res.success) {
        setPcMsg({ type: 'success', text: `${pcTarget === 'admin' ? 'Admin' : 'Staff'} passcode changed. Use the new one next time you sign in.` });
        setPcCurrent('');
        setPcNew('');
        setPcAgain('');
      } else {
        setPcMsg({ type: 'error', text: res.error || 'Could not change the passcode' });
      }
    } catch (err: any) {
      setPcMsg({ type: 'error', text: err?.message || 'Could not change the passcode' });
    } finally {
      setPcBusy(false);
    }
  };

  const testAlarmSound = () => {
    try {
      const audio = new Audio('/alarm-buzzer.wav');
      void audio.play();
      setTimeout(() => audio.pause(), 2500);
    } catch {
      // ignore audio failure
    }
  };

  return (
    <div className="space-y-5 max-w-[1400px] mx-auto w-full animate-in fade-in duration-200">
      {/* HEADER */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[28px] font-black text-black tracking-tight leading-tight">
            Store Settings{' '}
            <span className={`ml-1 align-middle rounded-full px-2.5 py-0.5 text-[11px] font-black uppercase tracking-wider ${channel === 'wholesale' ? 'bg-[#002A9A] text-white' : 'bg-[#E6EEFD] text-[#002A9A]'}`}>
              {channel === 'wholesale' ? 'Wholesale' : 'Retail'} profile
            </span>
          </h2>
          <p className="mt-1 text-xs font-semibold text-black/70">
            Shop profile used on {channel === 'wholesale' ? 'Wholesale' : 'Retail'} invoices, receipts, UPI payments and the app header.
            Switch counter in the sidebar to edit the other profile. Billing &amp; stock alert preferences and passcodes are shared.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleReset}
            disabled={saving || loading}
            className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#1D4ED8] bg-white px-4 py-2 text-[11px] font-black uppercase tracking-wider text-[#1D4ED8] transition-colors hover:bg-[#1D4ED8]/10 disabled:opacity-50 cursor-pointer"
          >
            <RotateCcw size={14} />
            Reset
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || loading}
            className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#1D4ED8] bg-[#1D4ED8] px-5 py-2 text-[11px] font-black uppercase tracking-wider text-white shadow-sm transition-all hover:brightness-110 active:scale-95 disabled:opacity-50 cursor-pointer"
          >
            <Save size={14} />
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-bold flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {feedback.type === 'success' ? <Check size={18} /> : null}
          <span>{feedback.message}</span>
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
        <div className="flex flex-col gap-5">
        {/* SHOP PROFILE */}
        <div className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
          <SectionTitle icon={<Store size={18} />} title="Shop Profile" hint="Brand emblem, owner, and business title" />
          <div className="space-y-4">
            <div className="flex items-center gap-4 p-3.5 bg-gray-50/80 rounded-2xl border border-gray-100">
              <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-[#1D4ED8] ring-1 ring-[#2F6FED]/50 shadow-sm">
                <img src={form.logoUrl || BRAND_LOGO} alt="Shop logo" className="block h-full w-full object-contain" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-black text-black">Company Logo</p>
                <p className="text-xs font-medium text-gray-500">Shown on receipts, invoices and the app. Square PNG works best.</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-bold text-white hover:brightness-110">
                    <Upload size={13} /> Upload logo
                    <input type="file" accept="image/*" className="hidden" onChange={(e) => { handleLogoFile(e.target.files?.[0]); e.target.value = ''; }} />
                  </label>
                  {form.logoUrl !== DEFAULT_SHOP_PROFILE.logoUrl && (
                    <button type="button" onClick={() => set('logoUrl', DEFAULT_SHOP_PROFILE.logoUrl)} className="text-xs font-bold text-gray-500 hover:text-shop hover:underline">
                      Use default
                    </button>
                  )}
                </div>
              </div>
            </div>

            <Field label="Full Name / Proprietor" error={errors.ownerName}>
              <input
                className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/25"
                value={form.ownerName}
                onChange={e => set('ownerName', e.target.value)}
                placeholder="Gouthaman R S"
              />
            </Field>

            <Field label="Shop Name" error={errors.name}>
              <input
                className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/25"
                value={form.name}
                onChange={e => set('name', e.target.value)}
                placeholder="Akshaya Products"
              />
            </Field>

            <Field label="Business Type / Tagline">
              <input
                className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/25"
                value={form.businessType}
                onChange={e => set('businessType', e.target.value)}
                placeholder="The joy of dressing is an art"
              />
            </Field>
          </div>
        </div>

        {/* CONTACT DETAILS */}
        <div className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
          <SectionTitle icon={<Phone size={18} />} title="Contact Details" hint="Phone, email and Instagram shown on bills and messages" />
          <div className="space-y-4">
            <Field label="Primary Phone Number" error={errors.phone}>
              <input type="tel" className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/25" value={form.phone} onChange={e => set('phone', e.target.value)} placeholder="90032 81076" />
            </Field>
            <Field label="Secondary / Shop Contact Number">
              <input type="tel" className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/25" value={form.shopContact} onChange={e => set('shopContact', e.target.value)} placeholder="80720 19838" />
            </Field>
            <Field label="Email Address" error={errors.email}>
              <input type="email" className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/25" value={form.email} onChange={e => set('email', e.target.value)} placeholder="akshayaproducts14@gmail.com" />
            </Field>
            <Field label="Instagram ID">
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400"><AtSign size={16} /></span>
                <input className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/25 pl-9" value={form.instagramId} onChange={e => set('instagramId', e.target.value)} placeholder="akshayaproducts" autoCapitalize="none" spellCheck={false} />
              </div>
            </Field>
            {form.instagramId.trim() && (
              <a href={instagramLink} target="_blank" rel="noopener noreferrer" className="block truncate text-xs font-bold text-shop hover:underline">
                Visit Instagram Profile: {instagramLink}
              </a>
            )}
          </div>
        </div>

          <div className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
            <SectionTitle icon={<Receipt size={18} />} title="Billing Defaults" hint="Every new bill starts with these. Staff can still change them on a single bill." />
            <div className="space-y-5">
              <div>
                <span className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black">Bill Type</span>
                <div className="flex rounded-xl border border-black/10 bg-white p-1">
                <button type="button" onClick={() => set('gstDefault', false)} className={`flex-1 rounded-lg px-3 py-2 text-[10px] font-black uppercase tracking-wider transition-colors ${!form.gstDefault ? 'bg-[#1D4ED8] text-white shadow' : 'text-gray-800 hover:bg-gray-50'}`}>Non-GST Bill</button>
                <button type="button" onClick={() => set('gstDefault', true)} className={`flex-1 rounded-lg px-3 py-2 text-[10px] font-black uppercase tracking-wider transition-colors ${form.gstDefault ? 'bg-[#1D4ED8] text-white shadow' : 'text-gray-800 hover:bg-gray-50'}`}>GST Invoice</button>
                </div>
              </div>
              <div>
                <span className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black">GST Is</span>
                <div className="flex rounded-xl border border-black/10 bg-white p-1">
                <button type="button" onClick={() => set('taxMode', 'exclusive')} className={`flex-1 rounded-lg px-3 py-2 text-[10px] font-black uppercase tracking-wider transition-colors ${form.taxMode === 'exclusive' ? 'bg-[#1D4ED8] text-white shadow' : 'text-gray-800 hover:bg-gray-50'}`}>Exclusive (+GST)</button>
                <button type="button" onClick={() => set('taxMode', 'inclusive')} className={`flex-1 rounded-lg px-3 py-2 text-[10px] font-black uppercase tracking-wider transition-colors ${form.taxMode === 'inclusive' ? 'bg-[#1D4ED8] text-white shadow' : 'text-gray-800 hover:bg-gray-50'}`}>Inclusive (Tax Incl.)</button>
                </div>
              </div>
              <Field label="GST Rate (%)" error={errors.gstRate}>
                <input type="number" min={0} max={100} step="0.5" className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-shop focus:ring-2 focus:ring-shop/25 sm:max-w-[10rem]" value={form.gstRate} onChange={e => set('gstRate', e.target.value)} />
                <span className="mt-1.5 block text-[11px] font-medium text-gray-500">Split equally into CGST and SGST on the bill.</span>
              </Field>
              {form.gstDefault && (
                <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800">
                  GST is applied automatically to every new bill ({form.taxMode === 'exclusive' ? 'added on top' : 'included in the price'} at {form.gstRate || 0}%).
                </p>
              )}
            </div>
          </div>

        {/* THEME */}
        <div className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
          <SectionTitle icon={<Palette size={18} />} title="Preferred Colour Theme" hint="Buttons, sidebar, headers and highlights across the app, coupons and payment pages" />
          <div className="grid grid-cols-1 gap-6">
            <div>
              <div className="flex flex-wrap gap-2.5">
                {CARD_COLOR_OPTIONS.map((o) => {
                  const active = normalizeHex(form.cardColor) === o.hex;
                  return (
                    <button
                      key={o.hex}
                      type="button"
                      onClick={() => setColor(o.hex)}
                      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors ${active ? 'border-[#1D4ED8] bg-[#1D4ED8] text-white' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400'}`}
                    >
                      <span className="h-5 w-5 rounded-full border border-white/40" style={{ backgroundColor: o.hex }} />
                      {o.name}
                      {active && <Check size={13} />}
                    </button>
                  );
                })}
              </div>
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <span className="text-xs font-bold uppercase tracking-wider text-gray-800">Custom colour</span>
                <input
                  type="color"
                  value={normalizeHex(form.cardColor) || DEFAULT_CARD_COLOR}
                  onChange={(e) => setColor(e.target.value)}
                  className="h-10 w-12 cursor-pointer rounded-lg border border-gray-200 bg-white p-1"
                />
                <input
                  value={form.cardColor}
                  onChange={(e) => setColor(e.target.value)}
                  placeholder="#002A9A"
                  maxLength={7}
                  className="w-32 rounded-xl border border-black/10 bg-white px-3 py-2 font-mono text-xs uppercase focus:border-[#2F6FED] focus:outline-none"
                />
                {errors.cardColor && <span className="text-xs font-bold text-red-600">{errors.cardColor}</span>}
              </div>
              <p className="mt-4 text-[11px] font-medium text-gray-500">
                The app previews the colour as you pick it. Click <b>Save Settings</b> to keep it; leaving without saving goes back to the saved colour.
              </p>
            </div>

            {(() => {
              const c = normalizeHex(form.cardColor) || DEFAULT_CARD_COLOR;
              return (
                <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
                  <div className="px-5 py-4 font-serif text-lg text-white" style={{ background: `linear-gradient(90deg, ${c}, ${shadeHex(c, -0.45)})` }}>
                    {form.name || DEFAULT_SHOP_PROFILE.name}
                  </div>
                  <div className="space-y-3 p-4">
                    <div className="flex gap-2">
                      {[c, shadeHex(c, -0.2), shadeHex(c, -0.45), shadeHex(c, 0.92), shadeHex(c, 0.86)].map((x, i) => (
                        <span key={i} className="h-9 flex-1 rounded-lg border border-black/5" style={{ backgroundColor: x }} />
                      ))}
                    </div>
                    <div className="rounded-lg py-2.5 text-center text-xs font-bold text-white" style={{ backgroundColor: c }}>Primary button</div>
                    <div className="rounded-lg px-3 py-2.5 text-xs font-bold" style={{ backgroundColor: shadeHex(c, 0.92), color: c }}>Highlight &middot; ₹2,500</div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
        </div>

        <div className="flex flex-col gap-5">
        {/* SHOP ADDRESS */}
        <div className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
          <SectionTitle icon={<MapPin size={18} />} title="Shop Address" hint="Printed on invoices, receipts, coupons and WhatsApp messages" />
          <Field label="Shop Address" error={errors.address}>
            <textarea rows={3} className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/25" value={form.address} onChange={e => set('address', e.target.value)} placeholder="20/50, Kutty Street, Conron Smith Nagar, Purasaiwakkam, Chennai - 600086" />
          </Field>
        </div>

        {/* INVENTORY STOCK ALERT */}
          <div className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
            <SectionTitle icon={<Bell size={18} />} title="Inventory Stock Alert" hint="Shown only on the Inventory page. A product, or each size of it, alerts when its stock reaches its own “Low Stock Alert” number. Set a default below for products without one." />
            <div className="space-y-3">
              {([
                ['lowStockAlarm', 'Low-stock alarm', 'A pop-up on the Inventory page when a product or size is at or below its alert limit. Turn off to stop the pop-up completely.'],
                ['alarmSound', 'Alarm sound', 'Beeps on the Inventory page until someone acknowledges the alarm. Turn off for a silent pop-up.'],
              ] as const).map(([key, title, desc]) => (
                <div key={key} className="flex items-center justify-between gap-4 rounded-xl border border-black/10 bg-white px-4 py-3">
                  <div>
                    <p className="text-xs font-black text-black">{title}</p>
                    <p className="text-xs font-medium text-gray-500">{desc}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form[key]}
                    onClick={() => set(key, !form[key])}
                    className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${form[key] ? 'bg-[#1D4ED8]' : 'bg-gray-300'}`}
                  >
                    <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${form[key] ? 'left-6' : 'left-1'}`} />
                  </button>
                </div>
              ))}
              <Field label="Default low-stock limit (units)" error={errors.defaultStockLimit}>
                <input
                  type="number"
                  min={0}
                  step={1}
                  className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-shop focus:ring-2 focus:ring-shop/25 sm:max-w-[10rem]"
                  value={form.defaultStockLimit}
                  onChange={e => set('defaultStockLimit', e.target.value)}
                />
                <span className="mt-1.5 block text-[11px] font-medium text-gray-500">
                  Used for products that have no limit of their own. {Number(form.defaultStockLimit) > 0 ? `They alert at ${Number(form.defaultStockLimit)} or fewer.` : '0 means they alert only when out of stock.'}
                </span>
              </Field>
              <button type="button" onClick={testAlarmSound} className="inline-flex items-center gap-2 rounded-full border border-gray-200 bg-white px-4 py-2 text-xs font-bold uppercase tracking-wider text-gray-800 hover:bg-gray-50">
                <Volume2 size={14} /> Test sound
              </button>
            </div>
          </div>

        {/* UPI PAYMENTS */}
        <div className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
          <SectionTitle icon={<QrCode size={18} />} title="UPI Payments" hint="Used for the billing QR code and the WhatsApp payment link" />
          <div className="space-y-5">
            <Field label="UPI ID" error={errors.upiId}>
              <input className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/25" value={form.upiId} onChange={e => set('upiId', e.target.value.trim())} placeholder="e.g. 9003281076@okaxis" autoCapitalize="none" spellCheck={false} />
              <span className="mt-1.5 block text-[11px] font-medium text-gray-500">Where customers&apos; payments arrive. Leave empty to switch UPI QR and payment links off.</span>
            </Field>
            <Field label="Payee Name">
              <input className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/25" value={form.upiPayeeName} onChange={e => set('upiPayeeName', e.target.value)} placeholder={form.name || "Akshaya Products"} />
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="GPay Number (optional)" error={errors.gpayNumber}>
                <input type="tel" className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/25" value={form.gpayNumber} onChange={e => set('gpayNumber', e.target.value)} placeholder="90032 81076" />
              </Field>
              <Field label="QR Renews Every (minutes)" error={errors.qrMinutes}>
                <input type="number" min={1} max={60} className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/25" value={form.qrMinutes} onChange={e => set('qrMinutes', e.target.value)} />
              </Field>
            </div>

            <div className="border-t border-gray-200 pt-5">
              <p className="text-xs font-black text-black">Preview</p>
              <p className="mb-3 text-xs font-medium text-gray-500">How the counter QR will look at billing (a test amount of ₹100).</p>
              <UpiQrPreview upiId={form.upiId} payee={form.upiPayeeName.trim() || form.name} gpay={form.gpayNumber} minutes={Number(form.qrMinutes) || DEFAULT_QR_MINUTES} />
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Field label="WhatsApp Payment Message">
              <textarea
                rows={10}
                className="w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/25"
                value={form.upiMessage}
                onChange={e => set('upiMessage', e.target.value)}
              />
              <span className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] font-medium text-gray-500">
                <span>
                  Use <b>{'{name}'}</b>, <b>{'{amount}'}</b>, <b>{'{shop}'}</b>, <b>{'{link}'}</b>, <b>{'{upi}'}</b>, <b>{'{gpay}'}</b>, <b>{'{bill}'}</b>.
                </span>
                <button type="button" onClick={() => set('upiMessage', DEFAULT_UPI_MESSAGE)} className="font-bold text-shop hover:underline">
                  Reset to default
                </button>
              </span>
            </Field>
            <div>
              <span className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black">Message Preview</span>
              <div className="whitespace-pre-wrap break-words rounded-xl border border-green-200 bg-green-50 p-4 text-xs text-gray-900">
                {fillUpiMessage(form.upiMessage, {
                  name: 'Priya',
                  amount: 2500,
                  shop: form.name,
                  upiId: form.upiId,
                  gpayNumber: form.gpayNumber,
                  link: form.upiId.trim() && isValidUpiId(form.upiId)
                    ? buildPayPageLink(siteBaseUrl() || 'https://your-site', { amount: 2500, name: 'Priya', note: 'P05W8CVE0' })
                    : '(add your UPI ID)',
                  bill: 'INV-0001',
                })}
              </div>
            </div>
          </div>
        </div>

        {/* PASSCODES */}
        <div className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
          <SectionTitle icon={<KeyRound size={18} />} title="Passcodes" hint="Change the passcode that admin or staff use to sign in. You confirm with the current admin passcode. People already signed in stay signed in." />
          <div className="grid grid-cols-1 gap-5">
            <div className="space-y-4">
              <div>
                <span className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black">Change the passcode for</span>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setPcTarget('staff')} className={`flex-1 rounded-xl border px-3 py-2.5 text-[10px] font-black uppercase tracking-wider transition-colors ${pcTarget === 'staff' ? 'border-[#1D4ED8] bg-[#2F6FED]/10 text-shop' : 'border-gray-200 text-gray-800 hover:bg-gray-50'}`}>Staff (billing only)</button>
                  <button type="button" onClick={() => setPcTarget('admin')} className={`flex-1 rounded-xl border px-3 py-2.5 text-[10px] font-black uppercase tracking-wider transition-colors ${pcTarget === 'admin' ? 'border-[#1D4ED8] bg-[#2F6FED]/10 text-shop' : 'border-gray-200 text-gray-800 hover:bg-gray-50'}`}>Admin (full access)</button>
                </div>
              </div>
              <Field label="Current admin passcode *">
                <PasswordInput autoComplete="off" value={pcCurrent} onChange={v => { setPcCurrent(v); setPcMsg(null); }} />
              </Field>
            </div>
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label={`New ${pcTarget} passcode *`}>
                  <PasswordInput autoComplete="new-password" value={pcNew} onChange={v => { setPcNew(v); setPcMsg(null); }} />
                </Field>
                <Field label="Type it again *">
                  <PasswordInput autoComplete="new-password" value={pcAgain} onChange={v => { setPcAgain(v); setPcMsg(null); }} />
                </Field>
              </div>
              <p className="text-[11px] font-medium text-gray-500">
                At least 4 characters, no spaces.{pcAgain && pcNew !== pcAgain ? ' The two entries do not match yet.' : ''}
              </p>
              <button
                type="button"
                onClick={handleChangePasscode}
                disabled={!pcReady || pcBusy}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1D4ED8] px-5 py-3 text-xs font-black uppercase tracking-wider text-white shadow transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:bg-gray-400"
              >
                <KeyRound size={14} /> {pcBusy ? 'Changing…' : `Change ${pcTarget} passcode`}
              </button>
              {pcMsg && (
                <p className={`rounded-xl border px-3.5 py-2 text-xs font-bold ${pcMsg.type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'}`}>{pcMsg.text}</p>
              )}
            </div>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
