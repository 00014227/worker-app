import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Search,
  Send as SendIcon,
  Check,
  Loader2,
  RotateCcw,
  Wand2,
  BarChart3,
  Download,
  Paperclip,
  X,
  MapPin,
  Truck,
  Package,
  Landmark,
  Clock,
  ChevronRight,
  Filter,
  Users,
  ShieldCheck,
} from 'lucide-react';
import {
  matchSuppliers,
  MatchedSupplier,
  MatchType,
} from '../lib/contractor-matcher';
import {
  tenderApi,
  SupplierRow,
  TenderMode,
  TENDER_MODE_LABELS,
  CreateTenderInput,
  CONTACT_CHANNEL_LABELS,
  CARGO_TYPES,
  CargoType,
  VEHICLE_GROUPS_BY_MODE,
  REF_TYPES_BY_MODE,
  GROUPAGE_VEHICLE_TYPE,
  PACKAGING_TYPES,
  vehicleTypesForMode,
  LOADING_METHODS,
  INCOTERMS,
  RouteBenchmark,
  BitrixDealRow,
  DealPrefill,
} from '../lib/api';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';

const MODES: TenderMode[] = ['auto', 'rail', 'air', 'sea'];
const CURRENCIES = ['USD', 'EUR', 'RUB', 'UZS', 'KZT', 'CNY'];
/** Repeat calculations should not start from scratch — remember the last input. */
const DRAFT_KEY = 'transasia.tender.draft';

/** Столько же пропускает бэкенд (MAX_MEDIA_BYTES) — больше мессенджер не примет. */
const MAX_FILE_MB = 20;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;

const fmtSize = (bytes: number): string =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} МБ`
    : `${Math.max(1, Math.round(bytes / 1024))} КБ`;

type FormState = Omit<
  CreateTenderInput,
  | 'weightKg'
  | 'vehicleCount'
  | 'cargoValue'
  | 'selfCost'
  | 'supplierIds'
  | 'volumeM3'
> & {
  weightKg: string;
  vehicleCount: string;
  cargoValue: string;
  selfCost: string;
  volumeM3: string;
  /** Значение <input type="datetime-local"> — местное время без зоны. */
  bidDeadline: string;
};

const emptyForm: FormState = {
  origin: '',
  originIndex: '',
  originCountry: '',
  destination: '',
  destinationIndex: '',
  destinationCountry: '',
  loadingDate: '',
  cargoType: 'генеральный',
  hazardClass: '',
  temperatureRegime: '',
  vehicleCount: '1',
  vehicleType: '',
  hsCodes: '',
  loadingMethod: '',
  weightKg: '',
  volumeM3: '',
  packaging: undefined,
  packagingNote: '',
  exportCustoms: '',
  importCustoms: '',
  incoterms: '',
  cargoValue: '',
  bidDeadline: '',
  conditions: '',
  comment: '',
  mode: undefined,
  cargo: '',
  currency: 'USD',
  selfCost: '',
};

/**
 * Поля сборного груза держатся за свой вид транспорта.
 *
 * Логист выбрал сборный, заполнил объём и упаковку, потом передумал и взял
 * фуру — объём остался бы в форме и уехал бы подрядчику вместе с кузовом,
 * у которого объём свой. Поэтому при любой смене вида транспорта поля
 * сборного либо сохраняются (если он сборным и остался), либо стираются.
 */
function groupageReset(
  vehicleType: string,
  f: FormState,
): Pick<FormState, 'vehicleType' | 'volumeM3' | 'packaging' | 'packagingNote'> {
  const groupage = vehicleType === GROUPAGE_VEHICLE_TYPE;
  return {
    vehicleType,
    volumeM3: groupage ? f.volumeM3 : '',
    packaging: groupage ? f.packaging : undefined,
    packagingNote: groupage ? f.packagingNote : '',
  };
}

const selectCls =
  'w-full h-10 rounded-lg border border-border bg-background px-2.5 text-sm outline-none transition-colors focus-visible:border-ring';

/** Подсказка со странами из парка подрядчиков — общий id на оба поля. */
const COUNTRY_LIST_ID = 'tender-country-options';

/**
 * Поле формы: подпись, звёздочка у обязательного и короткая ошибка под ним.
 *
 * Раньше незаполненное поле отличалось только красной рамкой, а что именно
 * не так — было написано одной строкой внизу страницы. При пяти пропусках
 * логист искал их глазами по всей форме.
 */
function Field({
  label,
  required,
  error,
  hint,
  className,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label className="flex items-center gap-1">
        {label}
        {required && <span className="text-red-500">*</span>}
      </Label>
      {children}
      {error ? (
        <p className="text-xs text-red-600">{error}</p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

/** Секция формы: белая плита с заголовком — как разделы карточки подрядчика. */
function FormSection({
  icon,
  title,
  hint,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="py-5">
      <CardContent className="space-y-4 px-5">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            {icon}
            {title}
          </h2>
          {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

/** Подгруппа внутри секции: подпись вместо лишней рамки. */
function SubGroup({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-3">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {title}
      </div>
      {children}
    </div>
  );
}

/**
 * Пункт маршрута. Город крупным полем, индекс и страна мельче под ним:
 * набирают всегда город, а равный вес трёх полей заставлял искать главное
 * глазами. Страна при этом остаётся отдельным полем — по ней идёт подбор
 * подрядчиков, и подставляется она по городу из справочника пунктов.
 */
function RoutePoint({
  title,
  dot,
  city,
  cityPlaceholder,
  cityError,
  onCity,
  onCityBlur,
  index,
  indexPlaceholder,
  onIndex,
  country,
  countryPlaceholder,
  onCountry,
}: {
  title: string;
  dot: string;
  city: string;
  cityPlaceholder: string;
  cityError?: string;
  onCity: (v: string) => void;
  onCityBlur: (v: string) => void;
  index: string;
  indexPlaceholder: string;
  onIndex: (v: string) => void;
  country: string;
  countryPlaceholder: string;
  onCountry: (v: string) => void;
}) {
  return (
    <div className="rounded-xl border border-border bg-background/60 p-3.5">
      <div className="mb-3 flex items-center gap-2">
        <span className={cn('h-2 w-2 rounded-full', dot)} />
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          {title}
        </span>
      </div>
      <div className="space-y-3">
        <Field label="Город" required error={cityError}>
          <Input
            value={city}
            onChange={(e) => onCity(e.target.value)}
            onBlur={(e) => onCityBlur(e.target.value)}
            placeholder={cityPlaceholder}
            className={cn('h-11 text-base', cityError && 'border-red-400')}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Индекс">
            <Input
              className="h-10"
              value={index}
              onChange={(e) => onIndex(e.target.value)}
              placeholder={indexPlaceholder}
            />
          </Field>
          <Field label="Страна">
            <Input
              className="h-10"
              list={COUNTRY_LIST_ID}
              value={country}
              onChange={(e) => onCountry(e.target.value)}
              placeholder={countryPlaceholder}
            />
          </Field>
        </div>
      </div>
    </div>
  );
}

/**
 * Достижимость подрядчика — то же правило, что было в списке подбора: Telegram
 * работает по @username ИЛИ по уже привязанному аккаунту, почта — по адресу.
 * Канал «оба» достаточно одного из двух.
 */
function reachability(s: SupplierRow) {
  const tgOk = !!(s.telegramUsername || s.telegramBound);
  const emailOk = !!s.email;
  const unreachable =
    (s.contactChannel === 'telegram' && !tgOk) ||
    (s.contactChannel === 'email' && !emailOk) ||
    (s.contactChannel === 'both' && !tgOk && !emailOk);
  return { tgOk, emailOk, unreachable };
}

/** Подписи и цвета трёх категорий подбора. Сами категории считает матчер. */
const MATCH_META: Record<
  MatchType,
  { label: string; dot: string; chip: string }
> = {
  full: {
    label: 'Подходит',
    dot: 'bg-green-600',
    chip: 'border-green-200 bg-green-50 text-green-700',
  },
  partial: {
    label: 'Частично',
    dot: 'bg-amber-500',
    chip: 'border-amber-200 bg-amber-50 text-amber-700',
  },
  none: {
    label: 'Не подходит',
    dot: 'bg-muted-foreground/40',
    chip: 'border-border bg-muted text-muted-foreground',
  },
};

/** Плитка сводки подбора. */
function StatTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card px-3 py-2">
      <div className={cn('text-lg font-semibold leading-tight', tone)}>
        {value}
      </div>
      <div className="text-[11px] leading-tight text-muted-foreground">
        {label}
      </div>
    </div>
  );
}

/** Выпадающий фильтр расширенной панели. */
function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label className="block space-y-1">
      <span className="block text-[11px] text-muted-foreground">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={selectCls}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * Подрядчик в подборе. Вместо прежней строки в шесть этажей — карточка с одной
 * главной строкой (имя и статус), одной служебной (страна, офис, связь) и
 * чипами: почему подходит или почему нет.
 *
 * Статус и причины берутся у матчера как есть; здесь к ним добавляются только
 * пометки о незаполненных данных — подбор ими не управляет, но логисту надо
 * видеть разницу между «не возит» и «не заполнено».
 */
function SupplierPick({
  item,
  checked,
  onToggle,
  vehicleType,
}: {
  item: MatchedSupplier;
  checked: boolean;
  onToggle: () => void;
  vehicleType: string;
}) {
  const s = item.supplier;
  const meta = MATCH_META[item.matchType];
  const { tgOk, emailOk, unreachable } = reachability(s);
  const fleet = s.vehicleTypes ?? [];
  const card = s.scorecard;

  const notes: string[] = [];
  if (vehicleType && fleet.length === 0) notes.push('парк не заполнен');
  if (s.transportModes.length === 0) notes.push('тип перевозки не задан');

  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(
        'w-full rounded-xl border px-3 py-2.5 text-left transition-colors',
        checked
          ? 'border-primary bg-primary/5'
          : 'border-border bg-card hover:bg-muted/40',
      )}
    >
      <span className="flex items-start gap-3">
        <span
          className={cn(
            'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border',
            checked
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border',
          )}
        >
          {checked && <Check size={11} />}
        </span>

        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-medium">{s.name}</span>
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium',
                meta.chip,
              )}
            >
              <span className={cn('h-1.5 w-1.5 rounded-full', meta.dot)} />
              {meta.label}
            </span>
            {unreachable && (
              <span className="rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700">
                нет контакта
              </span>
            )}
          </span>

          <span className="block truncate text-xs text-muted-foreground">
            {[
              s.country,
              s.offices.map((o) => o.name).join(', ') || null,
              CONTACT_CHANNEL_LABELS[s.contactChannel],
              tgOk && s.telegramUsername
                ? `@${s.telegramUsername.replace('@', '')}`
                : null,
              emailOk ? s.email : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>

          {(item.reasons.length > 0 || notes.length > 0) && (
            <span className="flex flex-wrap gap-1">
              {item.reasons.map((r) => (
                <span
                  key={r}
                  className={cn(
                    'rounded-md border px-1.5 py-0.5 text-[11px]',
                    item.matchType === 'none'
                      ? 'border-amber-200 bg-amber-50 text-amber-700'
                      : 'border-border bg-muted/60 text-muted-foreground',
                  )}
                >
                  {r}
                </span>
              ))}
              {notes.map((n) => (
                <span
                  key={n}
                  className="rounded-md border border-dashed border-border px-1.5 py-0.5 text-[11px] text-muted-foreground"
                >
                  {n}
                </span>
              ))}
            </span>
          )}

          {card && (card.reliability != null || card.invites > 0) && (
            <span className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck size={10} />
                {card.reliability != null
                  ? `надёжность ${card.reliability}`
                  : 'не проверен'}
              </span>
              {card.wins > 0 && <span>· перевозок {card.wins}</span>}
              {card.breaks > 0 && (
                <span className="text-red-600">· срывов {card.breaks}</span>
              )}
              {card.avgResponseMin != null && (
                <span>
                  · отвечает ~
                  {card.avgResponseMin < 60
                    ? `${card.avgResponseMin} мин`
                    : `${Math.round(card.avgResponseMin / 60)} ч`}
                </span>
              )}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

/** Два шага мастера. Второй неактивен, пока форма не заполнена и не пройдена. */
function Stepper({ step }: { step: 'form' | 'suppliers' }) {
  const items = [
    { key: 'form', label: 'Параметры запроса' },
    { key: 'suppliers', label: 'Подрядчики' },
  ] as const;
  return (
    <div className="flex items-center gap-1.5">
      {items.map((it, i) => {
        const active = step === it.key;
        const done = it.key === 'form' && step === 'suppliers';
        return (
          <span key={it.key} className="flex items-center gap-1.5">
            {i > 0 && (
              <ChevronRight size={13} className="text-muted-foreground" />
            )}
            <span
              className={cn(
                'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                active
                  ? 'border-primary bg-primary text-primary-foreground'
                  : done
                    ? 'border-green-200 bg-green-50 text-green-700'
                    : 'border-border text-muted-foreground/70',
              )}
            >
              <span
                className={cn(
                  'flex h-4 w-4 items-center justify-center rounded-full text-[10px]',
                  active
                    ? 'bg-white/20'
                    : done
                      ? 'bg-green-600 text-white'
                      : 'bg-muted',
                )}
              >
                {done ? <Check size={10} /> : i + 1}
              </span>
              {it.label}
            </span>
          </span>
        );
      })}
    </div>
  );
}

export default function NewRateRequestPage() {
  const navigate = useNavigate();
  /**
   * Якорь для прокрутки наверх при смене шага. Страница живёт внутри <main>
   * со своей прокруткой, а не в окне: window.scrollTo здесь ничего не двигает.
   */
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollTop = () =>
    rootRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const [form, setForm] = useState<FormState>(() => {
    try {
      const saved = localStorage.getItem(DRAFT_KEY);
      // Loading date is intentionally not restored — it's almost always different.
      // Dates are deliberately not restored — they're almost always different,
      // and a stale one would silently go out to contractors.
      if (saved) {
        const draft = {
          ...emptyForm,
          ...JSON.parse(saved),
          loadingDate: '',
          bidDeadline: '',
        };
        // Списки видов транспорта зависят от типа перевозки, а черновик мог
        // быть сохранён до этой правки или с другим типом. Форма открылась бы
        // со значением, которого нет в списке, и бэкенд отверг бы отправку
        // невнятным 400.
        const allowed = vehicleTypesForMode(draft.mode ?? 'auto');
        if (draft.vehicleType && !allowed.includes(draft.vehicleType))
          draft.vehicleType = '';
        return draft;
      }
    } catch {
      /* corrupted draft — start clean */
    }
    return emptyForm;
  });
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  /** Пока список едет, показываем заглушки, а не пустой подбор. */
  const [suppliersLoading, setSuppliersLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /** Кого менеджер снял вручную — автоподбор их больше не возвращает. */
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  /** Кого отметил именно автоподбор — только их он вправе снимать при смене маршрута. */
  const autoPicked = useRef<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  /**
   * Файлы живут в состоянии до создания запроса: приложить их можно только к
   * существующему запросу, а он создаётся в самом конце мастера.
   */
  const [files, setFiles] = useState<File[]>([]);
  /** Подсветка зоны, пока файл тащат над ней. */
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  /** Шаг 1 — параметры запроса, шаг 2 — подбор подрядчиков. */
  const [step, setStep] = useState<'form' | 'suppliers'>('form');
  /** Скрывать подрядчиков, у которых нужного кузова заведомо нет. */
  const [onlyMatchingVehicle, setOnlyMatchingVehicle] = useState(true);
  /** Отборы подбора. Пустая строка и 'all' — фильтр выключен. */
  const [matchFilter, setMatchFilter] = useState('all');
  const [contactFilter, setContactFilter] = useState('all');
  const [modeFilter, setModeFilter] = useState('');
  const [vehicleFilter, setVehicleFilter] = useState('');
  const [countryFilter, setCountryFilter] = useState('');
  const [officeFilter, setOfficeFilter] = useState('');
  /** Показать только отмеченных — проверить рассылку перед отправкой. */
  const [onlySelected, setOnlySelected] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  /** Рыночный ориентир по маршруту — грузится при переходе на шаг подбора. */
  const [benchmark, setBenchmark] = useState<RouteBenchmark | null>(null);
  /** Модалка выбора сделки Битрикса и её содержимое. */
  const [dealsOpen, setDealsOpen] = useState(false);
  const [deals, setDeals] = useState<BitrixDealRow[] | null>(null);
  const [dealsError, setDealsError] = useState<string | null>(null);
  const [dealSearch, setDealSearch] = useState('');
  const [prefilling, setPrefilling] = useState<number | null>(null);
  /** Из какой сделки заполнена форма (бейдж + список незаполненного). */
  const [prefilledFrom, setPrefilledFrom] = useState<DealPrefill | null>(null);

  useEffect(() => {
    tenderApi.suppliers
      .list()
      .then(setSuppliers)
      .catch((e) => setError((e as Error).message))
      .finally(() => setSuppliersLoading(false));
  }, []);

  // Persist the draft so a repeat request starts from the previous one.
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(form));
    } catch {
      /* quota */
    }
  }, [form]);

  const isTemp = form.cargoType === 'температурный';
  const isHazard = form.cargoType === 'опасный';
  const mode: TenderMode = form.mode ?? 'auto';
  const isGroupage = form.vehicleType === GROUPAGE_VEHICLE_TYPE;

  /**
   * Что можно выбрать в «Виде транспорта» при нынешнем типе перевозки.
   *
   * Температурный груз сужает список до рефрижераторов этого же типа: у авто
   * это кузов REF, у моря и железной дороги — рефконтейнер. Сам реф при этом
   * доступен любому грузу — под акцизный его спрашивают постоянно.
   */
  const vehicleGroups = useMemo(() => {
    const groups = VEHICLE_GROUPS_BY_MODE[mode];
    if (!isTemp) return groups;
    const refs = REF_TYPES_BY_MODE[mode];
    return groups
      .map((g) => ({ ...g, items: g.items.filter((v) => refs.includes(v)) }))
      .filter((g) => g.items.length > 0);
  }, [mode, isTemp]);

  const set = (patch: Partial<FormState>) =>
    setForm((f) => ({ ...f, ...patch }));

  /**
   * Смена типа перевозки. Вид транспорта, который новому типу не подходит,
   * обнуляется: иначе в морской запрос молча уехала бы фура, а подрядчик
   * посчитал бы ставку не по тому, что везём.
   */
  const setMode = (next: TenderMode) => {
    setForm((f) => {
      const allowed = vehicleTypesForMode(next);
      const keep = f.vehicleType && allowed.includes(f.vehicleType);
      const vehicleType = keep
        ? f.vehicleType
        : f.cargoType === 'температурный'
          ? REF_TYPES_BY_MODE[next][0]
          : '';
      return { ...f, mode: next, ...groupageReset(vehicleType, f) };
    });
  };

  /**
   * Вид транспорта меняется — объём и упаковка живут только у сборного груза.
   * Не очистив их, мы отправили бы подрядчику объём от прошлого выбора.
   */
  const setVehicleType = (vehicleType: string) =>
    setForm((f) => ({ ...f, ...groupageReset(vehicleType, f) }));

  /**
   * Подставляет страну по городу из справочника пунктов — без неё автоподбор
   * по направлению просто не с чем сопоставлять. Уже введённую страну не трогаем.
   */
  const fillCountry = async (
    city: string,
    field: 'originCountry' | 'destinationCountry',
  ) => {
    if (!city.trim()) return;
    const current =
      field === 'originCountry' ? form.originCountry : form.destinationCountry;
    if (current?.trim()) return;
    try {
      const { country } = await tenderApi.suppliers.resolveCountry(city);
      if (country)
        setForm((f) => (f[field]?.trim() ? f : { ...f, [field]: country }));
    } catch {
      /* справочник недоступен — менеджер введёт страну руками */
    }
  };

  const setCargoType = (cargoType: CargoType) => {
    setForm((f) => ({
      ...f,
      cargoType,
      // Реф доступен любому грузу, поэтому выбранный руками кузов при смене
      // типа груза больше не стираем. Обнуляется только тот REF, который мы
      // сами подставили под температурный груз: иначе после переключения на
      // генеральный в запрос уедет рефрижератор, которого логист не выбирал.
      vehicleType:
        cargoType === 'температурный'
          ? REF_TYPES_BY_MODE[f.mode ?? 'auto'][0]
          : f.cargoType === 'температурный' &&
              REF_TYPES_BY_MODE[f.mode ?? 'auto'].includes(f.vehicleType)
            ? ''
            : f.vehicleType,
      hazardClass: cargoType === 'опасный' ? f.hazardClass : '',
      temperatureRegime:
        cargoType === 'температурный' ? f.temperatureRegime : '',
    }));
  };

  // Подбор по маршруту: пересчитывается на лету, подходящие идут первыми.
  const matched = useMemo(
    () =>
      matchSuppliers(
        {
          originCountry: form.originCountry,
          destinationCountry: form.destinationCountry,
          mode: form.mode,
          vehicleType: form.vehicleType,
        },
        suppliers,
      ),
    [
      suppliers,
      form.originCountry,
      form.destinationCountry,
      form.mode,
      form.vehicleType,
    ],
  );

  const fullMatchIds = useMemo(
    () =>
      matched.filter((m) => m.matchType === 'full').map((m) => m.supplier.id),
    [matched],
  );

  // Автоотметка: ставим галочки на полных совпадениях, но не трогаем то, что
  // менеджер выбрал сам, и не возвращаем снятых вручную.
  useEffect(() => {
    const full = new Set(fullMatchIds.filter((id) => !dismissed.has(id)));
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of autoPicked.current) if (!full.has(id)) next.delete(id);
      for (const id of full) next.add(id);
      return next;
    });
    autoPicked.current = full;
  }, [fullMatchIds, dismissed]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const vehicle = onlyMatchingVehicle ? form.vehicleType : '';
    return matched.filter((m) => {
      const sup = m.supplier;
      // Поиск по всему, чем подрядчика зовут в системе: имя, @username,
      // телефон, почта. Раньше искали только по первым двум, и найти карточку
      // по номеру из письма было нельзя.
      if (q) {
        const hay = [
          sup.name,
          sup.telegramUsername ?? '',
          sup.phone ?? '',
          sup.email ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      // Пустой список кузовов НЕ скрывает подрядчика: пока поле не проставлено
      // (а сразу после его появления оно пусто у всех), фильтр иначе оставил бы
      // логиста с пустым списком. Отсеиваем только тех, у кого парк задан и
      // нужного кузова в нём нет.
      const fleet = sup.vehicleTypes ?? [];
      if (vehicle && fleet.length > 0 && !fleet.includes(vehicle)) return false;

      if (matchFilter !== 'all' && m.matchType !== matchFilter) return false;

      if (contactFilter !== 'all') {
        const r = reachability(sup);
        if (contactFilter === 'reachable' && r.unreachable) return false;
        if (contactFilter === 'unreachable' && !r.unreachable) return false;
        if (contactFilter === 'telegram' && !r.tgOk) return false;
        if (contactFilter === 'email' && !r.emailOk) return false;
      }

      if (modeFilter && !sup.transportModes.includes(modeFilter)) return false;
      if (vehicleFilter && !fleet.includes(vehicleFilter)) return false;
      if (countryFilter && (sup.country ?? '') !== countryFilter) return false;
      if (officeFilter && !sup.offices.some((o) => o.id === officeFilter))
        return false;
      if (onlySelected && !selected.has(sup.id)) return false;
      return true;
    });
  }, [
    matched,
    search,
    onlyMatchingVehicle,
    form.vehicleType,
    matchFilter,
    contactFilter,
    modeFilter,
    vehicleFilter,
    countryFilter,
    officeFilter,
    onlySelected,
    selected,
  ]);

  /** Сводка подбора — по тому, что сейчас в списке: иначе цифры и строки
   *  разошлись бы, как только включён хоть один фильтр. */
  const stats = useMemo(
    () => ({
      shown: filtered.length,
      full: filtered.filter((m) => m.matchType === 'full').length,
      partial: filtered.filter((m) => m.matchType === 'partial').length,
      none: filtered.filter((m) => m.matchType === 'none').length,
    }),
    [filtered],
  );

  /** Сколько расширенных фильтров включено — счётчик на кнопке. */
  const activeFilters = [
    matchFilter !== 'all',
    contactFilter !== 'all',
    !!modeFilter,
    !!vehicleFilter,
    !!countryFilter,
    !!officeFilter,
  ].filter(Boolean).length;

  const resetFilters = () => {
    setSearch('');
    setMatchFilter('all');
    setContactFilter('all');
    setModeFilter('');
    setVehicleFilter('');
    setCountryFilter('');
    setOfficeFilter('');
    setOnlySelected(false);
  };

  /** Справочники для фильтров — из тех подрядчиков, что уже загружены. */
  const supplierCountries = useMemo(
    () =>
      [...new Set(suppliers.map((x) => x.country?.trim()).filter(Boolean))]
        .map(String)
        .sort((a, b) => a.localeCompare(b, 'ru')),
    [suppliers],
  );
  const supplierOffices = useMemo(() => {
    const map = new Map<string, string>();
    for (const x of suppliers) for (const o of x.offices) map.set(o.id, o.name);
    return [...map].sort((a, b) => a[1].localeCompare(b[1], 'ru'));
  }, [suppliers]);
  const supplierVehicles = useMemo(
    () =>
      [...new Set(suppliers.flatMap((x) => x.vehicleTypes ?? []))].sort(
        (a, b) => a.localeCompare(b, 'ru'),
      ),
    [suppliers],
  );

  /**
   * Отметить всех подходящих из показанных. Снятых руками при этом возвращаем:
   * иначе следующий пересчёт автоподбора снимет их обратно, и кнопка выглядела
   * бы неработающей.
   */
  const selectAllFull = () => {
    const ids = filtered
      .filter((m) => m.matchType === 'full')
      .map((m) => m.supplier.id);
    if (ids.length === 0) return;
    setDismissed((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
    setSelected((prev) => new Set([...prev, ...ids]));
  };

  /**
   * Подгрузка по прокрутке: подрядчиков сотни, и рисовать их все разом незачем.
   * Ключ сброса — состав фильтров: поменяли условие, счёт начинается сначала.
   */
  const {
    visible: visibleSuppliers,
    ref: listEndRef,
    hasMore: hasMoreSuppliers,
  } = useInfiniteScroll(
    filtered,
    [
      search,
      matchFilter,
      contactFilter,
      modeFilter,
      vehicleFilter,
      countryFilter,
      officeFilter,
      String(onlySelected),
      String(onlyMatchingVehicle),
    ].join('|'),
    30,
  );

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    // Ручное снятие запоминаем, иначе следующий пересчёт вернёт галочку обратно.
    setDismissed((prev) => {
      const next = new Set(prev);
      if (selected.has(id)) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  /**
   * Что нашлось в Битриксе за пределами списка.
   *
   * Список под кнопкой — один этап, «Расчёт ставки». Сделку, которая ещё не
   * дошла до него или уже ушла дальше, видно только так.
   */
  const [foundDeals, setFoundDeals] = useState<BitrixDealRow[] | null>(null);
  const [searching, setSearching] = useState(false);

  /** Свои сделки первыми, затем остальные; поиск по названию и номеру. */
  const visibleDeals = useMemo(() => {
    const list = deals ?? [];
    const q = dealSearch.trim().toLowerCase();
    const found = q
      ? list.filter(
          (d) => d.title.toLowerCase().includes(q) || String(d.id).includes(q),
        )
      : list;
    return [...found].sort((a, b) => Number(b.mine) - Number(a.mine));
  }, [deals, dealSearch]);

  /**
   * Спрашиваем Битрикс, когда в загруженном списке совпадений нет.
   *
   * С задержкой: логист набирает номер по цифре, и запрос на каждую цифру
   * означал бы пять обращений к Битриксу вместо одного.
   */
  useEffect(() => {
    const q = dealSearch.trim();
    if (q.length < 2 || visibleDeals.length > 0) {
      setFoundDeals(null);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      tenderApi.tenders
        .searchBitrixDeals(q)
        .then((rows) => {
          if (!cancelled) setFoundDeals(rows);
        })
        .catch(() => {
          if (!cancelled) setFoundDeals([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setSearching(false);
    };
  }, [dealSearch, visibleDeals.length]);

  const openDeals = async () => {
    setDealsOpen(true);
    setDealsError(null);
    setDeals(null);
    try {
      setDeals(await tenderApi.tenders.bitrixDeals());
    } catch (e) {
      setDealsError((e as Error).message);
      setDeals([]);
    }
  };

  /**
   * Переносит поля сделки в форму. Заполняем только то, что пришло: пустые
   * значения не затирают уже введённое руками, иначе выбор сделки мог бы стереть
   * работу логиста.
   */
  const applyDeal = async (dealId: number) => {
    setPrefilling(dealId);
    setDealsError(null);
    try {
      const p = await tenderApi.tenders.dealPrefill(dealId);
      setForm((f) => ({
        ...f,
        origin: p.origin ?? f.origin,
        destination: p.destination ?? f.destination,
        originCountry: p.originCountry ?? f.originCountry,
        destinationCountry: p.destinationCountry ?? f.destinationCountry,
        cargo: p.cargo ?? f.cargo,
        cargoType: (p.cargoType as CargoType) ?? f.cargoType,
        temperatureRegime: p.temperatureRegime ?? f.temperatureRegime,
        // Сделка приносит свой тип перевозки, и прежний кузов может ему не
        // подходить: сделка по морю с «тент 90м3» из прошлого запроса — это
        // 400 при отправке. Температурный груз вдобавок сужает выбор до рефа.
        ...(() => {
          const nextMode = p.mode ?? f.mode ?? 'auto';
          const temp = (p.cargoType ?? f.cargoType) === 'температурный';
          const allowed = vehicleTypesForMode(nextMode);
          const vehicleType = temp
            ? REF_TYPES_BY_MODE[nextMode][0]
            : f.vehicleType && allowed.includes(f.vehicleType)
              ? f.vehicleType
              : '';
          return groupageReset(vehicleType, f);
        })(),
        weightKg: p.weightKg != null ? String(p.weightKg) : f.weightKg,
        hsCodes: p.hsCodes ?? f.hsCodes,
        vehicleCount:
          p.vehicleCount != null ? String(p.vehicleCount) : f.vehicleCount,
        incoterms: p.incoterms ?? f.incoterms,
        cargoValue: p.cargoValue != null ? String(p.cargoValue) : f.cargoValue,
        currency: p.currency ?? f.currency,
        mode: p.mode ?? f.mode,
        loadingDate: p.loadingDate ?? f.loadingDate,
        comment: p.comment ?? f.comment,
      }));
      setPrefilledFrom(p);
      setDealsOpen(false);
    } catch (e) {
      setDealsError((e as Error).message);
    } finally {
      setPrefilling(null);
    }
  };

  /**
   * Снимает все галочки, включая проставленные автоподбором. Снятых запоминаем
   * в `dismissed` — иначе следующий пересчёт автоподбора вернёт их обратно, и
   * кнопка выглядела бы неработающей. Вернуть можно ссылкой «Вернуть снятых».
   */
  const clearSelection = () => {
    setDismissed((prev) => new Set([...prev, ...selected]));
    setSelected(new Set());
    autoPicked.current = new Set();
  };

  /**
   * Обязательные поля — один источник и для счётчика «заполнено N из M», и для
   * списка незаполненного. Правила те же, что были в `missing`, но теперь
   * известен и знаменатель. Набор условный: у сборного груза нет количества
   * ТС, зато есть объём и упаковка, — поэтому M меняется вместе с формой, а не
   * задан числом.
   */
  const required = useMemo(() => {
    const list: { label: string; ok: boolean }[] = [
      { label: 'Город отправления', ok: !!form.origin.trim() },
      { label: 'Город назначения', ok: !!form.destination.trim() },
      { label: 'Наименование груза', ok: !!form.cargo?.trim() },
    ];
    if (isHazard)
      list.push({
        label: 'Класс опасности',
        ok: !!form.hazardClass?.trim(),
      });
    if (isTemp)
      list.push({
        label: 'Температурный режим',
        ok: !!form.temperatureRegime?.trim(),
      });
    list.push({ label: 'Вид транспорта', ok: !!form.vehicleType });
    const groupage = form.vehicleType === GROUPAGE_VEHICLE_TYPE;
    if (!groupage)
      list.push({
        label: 'Количество ТС',
        ok: !!form.vehicleCount && Number(form.vehicleCount) >= 1,
      });
    list.push({
      label: 'Масса брутто',
      ok: !!form.weightKg && Number(form.weightKg) > 0,
    });
    // Сборный груз продаётся по объёму: без него и без упаковки подрядчику
    // нечего считать, и он всё равно вернётся с вопросом.
    if (groupage) {
      list.push({
        label: 'Объём',
        ok: !!form.volumeM3 && Number(form.volumeM3) > 0,
      });
      list.push({ label: 'Упаковка', ok: !!form.packaging });
      if (form.packaging === 'иная')
        list.push({
          label: 'Описание упаковки',
          ok: !!form.packagingNote?.trim(),
        });
    }
    return list;
  }, [form, isHazard, isTemp]);

  const missing = useMemo(
    () => required.filter((f) => !f.ok).map((f) => f.label),
    [required],
  );
  const filledCount = required.length - missing.length;
  const ready = missing.length === 0;

  /** Страны из парка подрядчиков — подсказка в поле «Страна».
   *  Написание берём их же: подбор сопоставляет строки, и «ОАЭ» против «оаэ»
   *  тихо убирает подрядчика из совпадений. */
  const countryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const sup of suppliers) {
      if (sup.country?.trim()) set.add(sup.country.trim());
      for (const d of sup.directions ?? [])
        for (const part of d.split(/\s*[-–—]\s*/))
          if (part.trim()) set.add(part.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'ru'));
  }, [suppliers]);

  /**
   * Приёмка файлов — общая для кнопки и для перетаскивания. Ограничение в
   * 20 МБ то же, что у бэкенда: больше мессенджер всё равно не примет.
   */
  const addFiles = (picked: File[]) => {
    const tooBig = picked.filter((f) => f.size > MAX_FILE_BYTES);
    if (tooBig.length) {
      setError(
        `Больше ${MAX_FILE_MB} МБ мессенджер не примет: ${tooBig
          .map((f) => f.name)
          .join(', ')}`,
      );
    }
    setFiles((prev) => [
      ...prev,
      ...picked.filter((f) => f.size <= MAX_FILE_BYTES),
    ]);
  };

  /**
   * Короткая сводка для липкой строки: маршрут, перевозка и чем меряется груз.
   * Пустые части пропускаем — «→ Ташкент» без отправления честнее, чем «— → Ташкент».
   */
  const summary = useMemo(() => {
    const parts: string[] = [];
    const route = [form.origin.trim(), form.destination.trim()].filter(Boolean);
    if (route.length) parts.push(route.join(' → '));
    parts.push(TENDER_MODE_LABELS[mode]);
    if (form.vehicleType) {
      parts.push(
        form.vehicleType === GROUPAGE_VEHICLE_TYPE || !form.vehicleCount
          ? form.vehicleType
          : `${form.vehicleType} × ${form.vehicleCount}`,
      );
    }
    if (form.weightKg) parts.push(`${form.weightKg} кг`);
    if (form.volumeM3) parts.push(`${form.volumeM3} м³`);
    return parts;
  }, [form, mode]);

  /** Переход ко второму шагу — только на заполненной форме. */
  const goToSuppliers = () => {
    setTouched(true);
    if (missing.length) {
      setError(`Заполните обязательные поля: ${missing.join(', ')}`);
      return;
    }
    setError(null);
    setStep('suppliers');
    // Ориентир по маршруту нужен именно здесь — перед рассылкой. Ошибку глотаем:
    // отсутствие истории не должно мешать выбрать подрядчиков.
    tenderApi.tenders
      .benchmark({
        origin: form.origin,
        destination: form.destination,
        originCountry: form.originCountry,
        destinationCountry: form.destinationCountry,
        currency: form.currency,
      })
      .then(setBenchmark)
      .catch(() => setBenchmark(null));
    scrollTop();
  };

  const backToForm = () => {
    setError(null);
    setStep('form');
    scrollTop();
  };

  const submit = async () => {
    setTouched(true);
    if (missing.length) {
      // Поля правятся на первом шаге — возвращаем туда, иначе ошибку негде исправить.
      setError(`Заполните обязательные поля: ${missing.join(', ')}`);
      setStep('form');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const groupage = form.vehicleType === GROUPAGE_VEHICLE_TYPE;
      const payload: CreateTenderInput = {
        ...form,
        weightKg: Number(form.weightKg),
        // У сборного груза машин нет — есть место в чужой. Ноль или единица
        // в этом поле читались бы в письме как «одна машина».
        vehicleCount: groupage ? undefined : Number(form.vehicleCount),
        volumeM3: groupage && form.volumeM3 ? Number(form.volumeM3) : undefined,
        packaging: groupage ? form.packaging : undefined,
        packagingNote:
          groupage && form.packaging === 'иная'
            ? form.packagingNote
            : undefined,
        cargoValue: form.cargoValue ? Number(form.cargoValue) : undefined,
        // Пустая строка из поля «Ставка» не пройдёт валидацию числа на бэке.
        selfCost: form.selfCost ? Number(form.selfCost) : undefined,
        bitrixDealId: prefilledFrom?.dealId,
        // datetime-local has no timezone: parse it as the manager's local time and
        // send a real instant, otherwise the server (UTC) would shift it by hours.
        bidDeadline: form.bidDeadline
          ? new Date(form.bidDeadline).toISOString()
          : undefined,
        loadingMethod: form.loadingMethod || undefined,
        supplierIds: selected.size ? [...selected] : undefined,
      };
      const tender = await tenderApi.tenders.create(payload);
      // Файлы грузим после создания: приложить их можно только к существующему
      // запросу. Сбой на файле не отменяет сам запрос — иначе повторная отправка
      // формы создала бы второй такой же. Поэтому ведём на карточку запроса и
      // там говорим, что именно не приложилось: оттуда это чинится одной кнопкой.
      const failedFiles: string[] = [];
      for (const f of files) {
        try {
          await tenderApi.tenders.addAttachment(tender.id, f);
        } catch {
          failedFiles.push(f.name);
        }
      }
      navigate(`/rate-requests/${tender.id}`, {
        state: failedFiles.length
          ? { attachmentsFailed: failedFiles }
          : undefined,
      });
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  const invalid = (v: string | undefined) => touched && !v?.trim();
  /** Короткая ошибка под полем — только после попытки перейти дальше. */
  const err = (bad: boolean, text: string) =>
    touched && bad ? text : undefined;

  return (
    <div ref={rootRef} className="mx-auto w-full max-w-[1120px] space-y-5">
      <div className="flex items-center justify-between">
        <button
          onClick={() => navigate('/rate-requests')}
          className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1.5"
        >
          <ArrowLeft size={13} /> К запросам
        </button>
        <button
          onClick={() => {
            setForm(emptyForm);
            setFiles([]);
            setSelected(new Set());
            setDismissed(new Set());
            autoPicked.current = new Set();
            setTouched(false);
            setStep('form');
          }}
          className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1.5"
        >
          <RotateCcw size={12} /> Очистить форму
        </button>
      </div>

      {/*
        Шапка закреплена: форма длинная, и при прокрутке до таможни логист уже
        не видел, что он вообще заполняет, — отсюда запросы, уехавшие не по
        тому маршруту. Здесь же счётчик обязательных полей: «не заполнено: 5»
        не говорило, много это или почти всё.
      */}
      <div className="sticky top-0 z-20 -mx-1 border-b border-border bg-background/95 px-1 py-2.5 backdrop-blur">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h1 className="text-lg font-bold">Новый запрос ставок</h1>
          <Stepper step={step} />
          {step === 'form' && (
            <div className="ml-auto flex items-center gap-2.5">
              <span
                className={cn(
                  'text-xs font-medium',
                  ready ? 'text-green-700' : 'text-muted-foreground',
                )}
              >
                {ready
                  ? 'Обязательные поля заполнены'
                  : `Заполнено ${filledCount} из ${required.length}`}
              </span>
              <div className="h-1.5 w-24 overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    'h-full rounded-full transition-all',
                    ready ? 'bg-green-600' : 'bg-primary',
                  )}
                  style={{
                    width: `${Math.round((filledCount / Math.max(1, required.length)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}
          {step === 'suppliers' && (
            <span className="ml-auto text-xs text-muted-foreground">
              {selected.size > 0
                ? `Выбрано подрядчиков: ${selected.size}`
                : 'Подрядчики не выбраны'}
            </span>
          )}
        </div>

        {step === 'form' && summary.length > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {summary.map((part, i) => (
              <span key={part} className="flex items-center gap-2">
                {i > 0 && <span>·</span>}
                <span className="font-medium text-foreground">{part}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {step === 'form' && (
        <>
          {/* Подсказка со странами — общая для обоих полей маршрута. */}
          <datalist id={COUNTRY_LIST_ID}>
            {countryOptions.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>

          {/* Автозаполнение из сделки: логисту не нужно перебивать руками то,
              что уже заведено в Битриксе. */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <Download size={15} className="mt-0.5 shrink-0 text-primary" />
              <div className="min-w-0 text-xs">
                {prefilledFrom ? (
                  <>
                    <div>
                      Заполнено из сделки{' '}
                      <span className="font-medium">
                        #{prefilledFrom.dealId} {prefilledFrom.dealTitle}
                      </span>
                    </div>
                    {prefilledFrom.unmapped.length > 0 && (
                      <div className="mt-0.5 text-amber-700">
                        Заполните вручную: {prefilledFrom.unmapped.join(', ')}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="font-medium">Импорт из Битрикса</div>
                    <div className="text-muted-foreground">
                      Поля подставятся из сделки на этапе «Расчет ставки» —
                      перебивать руками не нужно.
                    </div>
                  </>
                )}
                {dealsError && !dealsOpen && (
                  <div className="mt-0.5 text-red-600">{dealsError}</div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={openDeals}
              disabled={prefilling != null}
              className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {prefilling != null ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Download size={13} />
              )}
              {prefilledFrom ? 'Выбрать другую сделку' : 'Заполнить из сделки'}
            </button>
          </div>

          {/* ── Маршрут ── */}
          <FormSection
            icon={<MapPin size={14} className="text-primary" />}
            title="Маршрут"
          >
            <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-center">
              <RoutePoint
                title="Откуда"
                dot="bg-primary"
                city={form.origin}
                cityPlaceholder="Москва"
                cityError={err(
                  !form.origin.trim(),
                  'Укажите город отправления',
                )}
                onCity={(v) => set({ origin: v })}
                onCityBlur={(v) => fillCountry(v, 'originCountry')}
                index={form.originIndex ?? ''}
                indexPlaceholder="101000"
                onIndex={(v) => set({ originIndex: v })}
                country={form.originCountry ?? ''}
                countryPlaceholder="Россия"
                onCountry={(v) => set({ originCountry: v })}
              />
              <div className="hidden justify-center text-muted-foreground lg:flex">
                <ArrowRight size={16} />
              </div>
              <RoutePoint
                title="Куда"
                dot="bg-green-600"
                city={form.destination}
                cityPlaceholder="Ташкент"
                cityError={err(
                  !form.destination.trim(),
                  'Укажите город назначения',
                )}
                onCity={(v) => set({ destination: v })}
                onCityBlur={(v) => fillCountry(v, 'destinationCountry')}
                index={form.destinationIndex ?? ''}
                indexPlaceholder="100000"
                onIndex={(v) => set({ destinationIndex: v })}
                country={form.destinationCountry ?? ''}
                countryPlaceholder="Узбекистан"
                onCountry={(v) => set({ destinationCountry: v })}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Подбор подрядчиков идёт по странам — они подставляются по городу
              сами, если есть в справочнике пунктов.
            </p>
          </FormSection>

          {/* ── Перевозка ── */}
          <FormSection
            icon={<Truck size={14} className="text-primary" />}
            title="Перевозка"
          >
            {/*
              Тип перевозки стоит первым и определяет остальное: до 21.12.2026
              он был последним полем карточки, а список кузовов не зависел от
              него вовсе, и в морской запрос уходила фура.
            */}
            <Field label="Тип перевозки" required>
              <div className="flex flex-wrap gap-2">
                {MODES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={cn(
                      'rounded-lg border px-3.5 py-2 text-xs font-medium transition-all',
                      mode === m
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border text-muted-foreground hover:bg-muted/50',
                    )}
                  >
                    {TENDER_MODE_LABELS[m]}
                  </button>
                ))}
              </div>
            </Field>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field
                label="Вид транспорта"
                required
                error={err(!form.vehicleType, 'Выберите вид транспорта')}
                hint={
                  isTemp
                    ? 'Температурный груз — только рефрижератор.'
                    : undefined
                }
              >
                <select
                  value={form.vehicleType}
                  onChange={(e) => setVehicleType(e.target.value)}
                  className={cn(
                    selectCls,
                    invalid(form.vehicleType) && 'border-red-400',
                  )}
                >
                  <option value="">— выберите —</option>
                  {vehicleGroups.map((g) => (
                    <optgroup key={g.label} label={g.label}>
                      {g.items.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </Field>

              {/* У сборного груза машин нет — есть место в чужой. */}
              {!isGroupage && (
                <Field
                  label="Количество ТС"
                  required
                  error={err(Number(form.vehicleCount) < 1, 'Минимум одна')}
                >
                  <Input
                    type="number"
                    min={1}
                    className={cn(
                      'h-10',
                      touched &&
                        Number(form.vehicleCount) < 1 &&
                        'border-red-400',
                    )}
                    value={form.vehicleCount}
                    onChange={(e) => set({ vehicleCount: e.target.value })}
                  />
                </Field>
              )}

              <Field label="Способ погрузки">
                <select
                  value={form.loadingMethod ?? ''}
                  onChange={(e) => set({ loadingMethod: e.target.value })}
                  className={selectCls}
                >
                  <option value="">— не указан —</option>
                  {LOADING_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            {/*
              Объём и упаковка — то, по чему подрядчик считает место в машине.
              Показываются только у сборного: у кузова и контейнера объём
              задаёт сам транспорт, и лишние поля там только шум.
            */}
            {isGroupage && (
              <div className="space-y-3 rounded-xl border border-dashed border-border bg-background/60 p-3.5">
                <p className="text-xs text-muted-foreground">
                  Сборный груз: подрядчик считает по объёму и упаковке.
                </p>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field
                    label="Объём, м³"
                    required
                    error={err(
                      !form.volumeM3 || Number(form.volumeM3) <= 0,
                      'Укажите объём',
                    )}
                  >
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      value={form.volumeM3}
                      onChange={(e) => set({ volumeM3: e.target.value })}
                      placeholder="12.5"
                      className={cn(
                        'h-10',
                        touched &&
                          (!form.volumeM3 || Number(form.volumeM3) <= 0) &&
                          'border-red-400',
                      )}
                    />
                  </Field>
                  <Field
                    label="Упаковка"
                    required
                    className="sm:col-span-2"
                    error={err(!form.packaging, 'Выберите упаковку')}
                  >
                    <div className="flex flex-wrap gap-2">
                      {PACKAGING_TYPES.map((pk) => (
                        <button
                          key={pk}
                          type="button"
                          onClick={() => set({ packaging: pk })}
                          className={cn(
                            'rounded-lg border px-3.5 py-2 text-xs font-medium transition-all',
                            form.packaging === pk
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-border text-muted-foreground hover:bg-muted/50',
                            touched && !form.packaging && 'border-red-400',
                          )}
                        >
                          {pk}
                        </button>
                      ))}
                    </div>
                  </Field>
                </div>
                {/* «Иная» без пояснения подрядчику ничего не говорит. */}
                {form.packaging === 'иная' && (
                  <Field
                    label="Опишите упаковку"
                    required
                    error={err(
                      !form.packagingNote?.trim(),
                      'Без описания «иная» подрядчику ничего не говорит',
                    )}
                  >
                    <Input
                      value={form.packagingNote ?? ''}
                      onChange={(e) => set({ packagingNote: e.target.value })}
                      placeholder="мягкие биг-бэги на поддонах"
                      maxLength={300}
                      className={cn(
                        'h-10',
                        invalid(form.packagingNote) && 'border-red-400',
                      )}
                    />
                  </Field>
                )}
              </div>
            )}
          </FormSection>

          {/* ── Груз ── */}
          <FormSection
            icon={<Package size={14} className="text-primary" />}
            title="Груз"
          >
            <SubGroup title="Основные характеристики">
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Дата погрузки">
                  <Input
                    type="date"
                    className="h-10"
                    value={form.loadingDate}
                    onChange={(e) => set({ loadingDate: e.target.value })}
                  />
                </Field>
                <Field
                  label="Масса брутто, кг"
                  required
                  error={err(
                    !form.weightKg || Number(form.weightKg) <= 0,
                    'Укажите массу',
                  )}
                >
                  <Input
                    type="number"
                    value={form.weightKg}
                    onChange={(e) => set({ weightKg: e.target.value })}
                    placeholder="5000"
                    className={cn(
                      'h-10',
                      touched &&
                        (!form.weightKg || Number(form.weightKg) <= 0) &&
                        'border-red-400',
                    )}
                  />
                </Field>
                <Field
                  label="Наименование груза"
                  required
                  error={err(!form.cargo?.trim(), 'Что везём')}
                >
                  <Input
                    value={form.cargo ?? ''}
                    onChange={(e) => set({ cargo: e.target.value })}
                    placeholder="Оборудование"
                    className={cn(
                      'h-10',
                      invalid(form.cargo) && 'border-red-400',
                    )}
                  />
                </Field>
              </div>
            </SubGroup>

            <SubGroup title="Категория груза">
              <div className="flex flex-wrap gap-2">
                {CARGO_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setCargoType(t)}
                    className={cn(
                      'rounded-lg border px-3.5 py-2 text-xs font-medium capitalize transition-all',
                      form.cargoType === t
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border text-muted-foreground hover:bg-muted/50',
                    )}
                  >
                    {t}
                  </button>
                ))}
              </div>

              {/* Условные поля: появляются по выбранной категории. */}
              {(isHazard || isTemp) && (
                <div className="grid gap-4 sm:grid-cols-2">
                  {isHazard && (
                    <Field
                      label="Класс опасности"
                      required
                      error={err(
                        !form.hazardClass?.trim(),
                        'Укажите класс опасности',
                      )}
                    >
                      <Input
                        value={form.hazardClass ?? ''}
                        onChange={(e) => set({ hazardClass: e.target.value })}
                        placeholder="напр. 3 (легковоспламеняющиеся жидкости)"
                        className={cn(
                          'h-10',
                          invalid(form.hazardClass) && 'border-red-400',
                        )}
                      />
                    </Field>
                  )}
                  {isTemp && (
                    <Field
                      label="Температурный режим"
                      required
                      error={err(
                        !form.temperatureRegime?.trim(),
                        'Укажите режим',
                      )}
                    >
                      <Input
                        value={form.temperatureRegime ?? ''}
                        onChange={(e) =>
                          set({ temperatureRegime: e.target.value })
                        }
                        placeholder="напр. +2…+8 °C"
                        className={cn(
                          'h-10',
                          invalid(form.temperatureRegime) && 'border-red-400',
                        )}
                      />
                    </Field>
                  )}
                </div>
              )}
            </SubGroup>

            <SubGroup title="Коммерческие характеристики">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Код ТНВЭД"
                  hint="Несколько кодов — через запятую: 8471, 8473."
                >
                  <Input
                    className="h-10"
                    value={form.hsCodes}
                    onChange={(e) => set({ hsCodes: e.target.value })}
                    placeholder="8471, 8473"
                  />
                </Field>
                <Field label="Стоимость груза">
                  <div className="flex gap-2">
                    <Input
                      type="number"
                      className="h-10"
                      value={form.cargoValue}
                      onChange={(e) => set({ cargoValue: e.target.value })}
                      placeholder="45000"
                    />
                    <select
                      value={form.currency ?? ''}
                      onChange={(e) => set({ currency: e.target.value })}
                      className={cn(selectCls, 'w-24 shrink-0')}
                    >
                      {CURRENCIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </Field>
              </div>
            </SubGroup>
          </FormSection>

          {/* ── Таможня и условия ── */}
          <FormSection
            icon={<Landmark size={14} className="text-primary" />}
            title="Таможня и условия"
          >
            <SubGroup title="Таможенное оформление">
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Экспортное оформление">
                  <Input
                    className="h-10"
                    value={form.exportCustoms}
                    onChange={(e) => set({ exportCustoms: e.target.value })}
                    placeholder="Москва, СВХ"
                  />
                </Field>
                <Field label="Импортное оформление">
                  <Input
                    className="h-10"
                    value={form.importCustoms}
                    onChange={(e) => set({ importCustoms: e.target.value })}
                    placeholder="Ташкент, СВХ Сергели"
                  />
                </Field>
                <Field label="Инкотермс">
                  <select
                    value={form.incoterms}
                    onChange={(e) => set({ incoterms: e.target.value })}
                    className={selectCls}
                  >
                    <option value="">— выберите —</option>
                    {INCOTERMS.map((i) => (
                      <option key={i} value={i}>
                        {i}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            </SubGroup>

            <SubGroup title="Условия запроса">
              {/* Дедлайн выделен: по нему подрядчик понимает, когда он опоздал,
                  а логист — когда пора напоминать. */}
              <div className="rounded-xl border border-primary/20 bg-primary/5 p-3.5">
                <div className="flex flex-wrap items-end gap-3">
                  <Field
                    label="Дедлайн подачи ставки"
                    className="min-w-[14rem]"
                  >
                    <Input
                      type="datetime-local"
                      className="h-10 bg-card"
                      value={form.bidDeadline}
                      onChange={(e) => set({ bidDeadline: e.target.value })}
                    />
                  </Field>
                  <p className="flex items-center gap-1.5 pb-2 text-xs text-muted-foreground">
                    <Clock size={12} className="text-primary" />
                    До какого момента ждём ставку от подрядчика.
                  </p>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Особые условия">
                  <Input
                    className="h-10"
                    value={form.conditions ?? ''}
                    onChange={(e) => set({ conditions: e.target.value })}
                    placeholder="Груз на палетах, растентовка…"
                  />
                </Field>
                <Field label="Комментарий">
                  <Input
                    className="h-10"
                    value={form.comment ?? ''}
                    onChange={(e) => set({ comment: e.target.value })}
                  />
                </Field>
                <Field label="Ставка, указывается в $">
                  <Input
                    className="h-10"
                    value={form.selfCost ?? ''}
                    onChange={(e) =>
                      set({ selfCost: e.target.value.replace('-', '') })
                    }
                    placeholder="1000"
                    type="number"
                    min={0}
                  />
                </Field>
              </div>
            </SubGroup>
          </FormSection>

          {/* ── Файлы ── */}
          <FormSection
            icon={<Paperclip size={14} className="text-primary" />}
            title="Файлы"
            hint="Уйдут каждому подрядчику вместе с запросом: в письмо вложением, в Telegram документом."
          >
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                addFiles([...e.dataTransfer.files]);
              }}
              className={cn(
                'flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed px-4 py-6 text-center transition-colors',
                dragOver
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:bg-muted/40',
              )}
            >
              <Paperclip size={18} className="text-muted-foreground" />
              <span className="text-sm font-medium">
                Перетащите файлы сюда или нажмите, чтобы выбрать
              </span>
              <span className="text-xs text-muted-foreground">
                Спецификация груза, схема погрузки, список мест. До{' '}
                {MAX_FILE_MB} МБ на файл.
              </span>
              <input
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  addFiles([...(e.target.files ?? [])]);
                  // Сбрасываем input: иначе повторный выбор того же файла
                  // не вызовет onChange, и он просто не приложится.
                  e.target.value = '';
                }}
              />
            </label>

            {files.length > 0 && (
              <ul className="space-y-1.5">
                {files.map((f, i) => (
                  <li
                    key={`${f.name}-${i}`}
                    className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm"
                  >
                    <Paperclip
                      size={14}
                      className="shrink-0 text-muted-foreground"
                    />
                    <span className="flex-1 truncate">{f.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {fmtSize(f.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setFiles((prev) => prev.filter((_, j) => j !== i))
                      }
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                      title="Убрать файл"
                    >
                      <X size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </FormSection>

          {/*
            Нижняя панель держится у края окна: до неё было двенадцать полей
            прокрутки, и проверить, всё ли заполнено, можно было только внизу.
            Кнопка остаётся нажимаемой и при незаполненной форме — именно
            нажатие подсвечивает поля, а счётчик рядом говорит, сколько их.
          */}
          <div className="sticky bottom-0 z-20 -mx-1 flex flex-wrap items-center gap-3 border-t border-border bg-background/95 px-1 py-3 backdrop-blur">
            <button
              onClick={goToSuppliers}
              className={cn(
                'flex h-11 items-center gap-2 rounded-lg px-5 text-sm font-medium transition-colors',
                ready
                  ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                  : 'border border-border bg-card text-muted-foreground hover:bg-muted/50',
              )}
            >
              Далее — подрядчики <ArrowRight size={15} />
              {!ready && (
                <span className="rounded-full bg-red-100 px-1.5 py-0.5 text-[11px] font-medium text-red-700">
                  {missing.length}
                </span>
              )}
            </button>
            <span className="min-w-0 flex-1 text-xs text-muted-foreground">
              {ready
                ? 'Подрядчики будут подобраны автоматически по направлению и параметрам перевозки.'
                : `Осталось заполнить: ${missing.join(', ')}.`}
            </span>
          </div>
        </>
      )}

      {/* ── Шаг 2: подрядчики ── */}
      {step === 'suppliers' && (
        <>
          {/* Параметры запроса — чтобы менеджер видел, под что подбирает. */}
          <Card className="py-4">
            <CardContent className="space-y-3 px-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold">
                    {form.origin} → {form.destination}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    {[
                      form.originCountry && form.destinationCountry
                        ? `${form.originCountry} → ${form.destinationCountry}`
                        : null,
                      TENDER_MODE_LABELS[mode],
                      // Дата из <input type=date> — «2026-08-01», парсится как
                      // UTC-полночь. Без timeZone:'UTC' в западных зонах
                      // показывался бы предыдущий день.
                      form.loadingDate
                        ? new Date(form.loadingDate).toLocaleDateString(
                            'ru-RU',
                            { timeZone: 'UTC' },
                          )
                        : null,
                      form.cargoType,
                      form.weightKg
                        ? `${Number(form.weightKg).toLocaleString('ru-RU')} кг`
                        : null,
                      form.volumeM3 ? `${form.volumeM3} м³` : null,
                      form.vehicleType
                        ? isGroupage
                          ? form.vehicleType
                          : `${form.vehicleType} × ${form.vehicleCount}`
                        : null,
                      form.incoterms,
                    ]
                      .filter(Boolean)
                      .map((part, k) => (
                        <span key={`${part}-${k}`} className="flex gap-2">
                          {k > 0 && <span>·</span>}
                          {part}
                        </span>
                      ))}
                  </div>
                </div>
                <button
                  onClick={backToForm}
                  className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium transition-colors hover:bg-muted/50"
                >
                  <ArrowLeft size={13} /> Изменить параметры
                </button>
              </div>

              {/* Рыночный ориентир до рассылки: видно, адекватна ли будущая ставка. */}
              {benchmark && (
                <div className="flex items-start gap-1.5 border-t pt-2 text-xs">
                  <BarChart3
                    size={12}
                    className="mt-0.5 shrink-0 text-muted-foreground"
                  />
                  {benchmark.level !== 'global' &&
                  benchmark.medianPurchase != null ? (
                    <p className="text-muted-foreground">
                      Ориентир
                      {benchmark.level === 'country'
                        ? ` по направлению ${benchmark.scope}`
                        : ' по маршруту'}
                      :{' '}
                      <span className="font-medium text-foreground">
                        {Number(benchmark.medianPurchase).toLocaleString(
                          'ru-RU',
                        )}{' '}
                        {benchmark.currency}
                      </span>
                      {benchmark.minBid != null && benchmark.maxBid != null && (
                        <>
                          {' '}
                          · ставки{' '}
                          {Number(benchmark.minBid).toLocaleString('ru-RU')}–
                          {Number(benchmark.maxBid).toLocaleString('ru-RU')}
                        </>
                      )}
                      {' · '}
                      <span
                        className={cn(!benchmark.reliable && 'text-amber-700')}
                      >
                        {benchmark.reliable
                          ? `по ${benchmark.purchases} закупкам`
                          : `мало данных: ${benchmark.purchases} закупк${benchmark.purchases === 1 ? 'а' : 'и'}`}
                      </span>
                    </p>
                  ) : (
                    <p className="text-muted-foreground">
                      По этому маршруту истории закупок пока нет — сравнивать
                      ставки будет не с чем.
                    </p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Сводка подбора: считается из показанного списка и меняется вместе
              с фильтрами. */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <StatTile label="Найдено" value={stats.shown} />
            <StatTile
              label="Подходят"
              value={stats.full}
              tone="text-green-700"
            />
            <StatTile
              label="Частично"
              value={stats.partial}
              tone="text-amber-700"
            />
            <StatTile
              label="Выбрано"
              value={selected.size}
              tone="text-primary"
            />
          </div>

          <FormSection
            icon={<Users size={14} className="text-primary" />}
            title="Подрядчики"
            hint="Отмеченные получат запрос. Неподходящих можно выбрать вручную — список их не прячет."
          >
            {/* Поиск и фильтры */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[16rem] flex-1">
                <Search
                  size={13}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  className="h-10 pl-8"
                  placeholder="Название, @username, телефон, почта…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <button
                type="button"
                onClick={() => setFiltersOpen((v) => !v)}
                className={cn(
                  'flex h-10 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors',
                  filtersOpen || activeFilters > 0
                    ? 'border-primary bg-primary/5 text-primary'
                    : 'border-border text-muted-foreground hover:bg-muted/50',
                )}
              >
                <Filter size={13} /> Фильтры
                {activeFilters > 0 && (
                  <span className="rounded-full bg-primary px-1.5 text-[11px] text-primary-foreground">
                    {activeFilters}
                  </span>
                )}
              </button>
              {(activeFilters > 0 || search.trim() || onlySelected) && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="flex h-10 items-center gap-1.5 rounded-lg border border-border px-3 text-xs text-muted-foreground transition-colors hover:bg-muted/50"
                >
                  <RotateCcw size={12} /> Сбросить
                </button>
              )}
            </div>

            {filtersOpen && (
              <div className="space-y-3 rounded-xl border border-border bg-background/60 p-3.5">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <FilterSelect
                    label="Соответствие"
                    value={matchFilter}
                    onChange={setMatchFilter}
                    options={[
                      { value: 'all', label: 'Все подрядчики' },
                      { value: 'full', label: 'Подходят' },
                      { value: 'partial', label: 'Частично подходят' },
                      { value: 'none', label: 'Не подходят' },
                    ]}
                  />
                  <FilterSelect
                    label="Связь"
                    value={contactFilter}
                    onChange={setContactFilter}
                    options={[
                      { value: 'all', label: 'Любая' },
                      { value: 'reachable', label: 'Есть контакт' },
                      { value: 'unreachable', label: 'Нет контакта' },
                      { value: 'telegram', label: 'Telegram' },
                      { value: 'email', label: 'Почта' },
                    ]}
                  />
                  <FilterSelect
                    label="Тип перевозки"
                    value={modeFilter}
                    onChange={setModeFilter}
                    options={[
                      { value: '', label: 'Любой' },
                      ...MODES.map((m) => ({
                        value: m,
                        label: TENDER_MODE_LABELS[m],
                      })),
                    ]}
                  />
                  <FilterSelect
                    label="Вид транспорта"
                    value={vehicleFilter}
                    onChange={setVehicleFilter}
                    options={[
                      { value: '', label: 'Любой' },
                      ...supplierVehicles.map((v) => ({
                        value: v,
                        label: v,
                      })),
                    ]}
                  />
                  <FilterSelect
                    label="Страна подрядчика"
                    value={countryFilter}
                    onChange={setCountryFilter}
                    options={[
                      { value: '', label: 'Любая' },
                      ...supplierCountries.map((c) => ({
                        value: c,
                        label: c,
                      })),
                    ]}
                  />
                  <FilterSelect
                    label="Офис"
                    value={officeFilter}
                    onChange={setOfficeFilter}
                    options={[
                      { value: '', label: 'Любой' },
                      ...supplierOffices.map(([id, name]) => ({
                        value: id,
                        label: name,
                      })),
                    ]}
                  />
                </div>

                {/* Кузов берём из шага «Перевозка» — отдельно выбирать его не
                    нужно. Если он не задан, фильтровать не по чему. */}
                {form.vehicleType && (
                  <label className="flex cursor-pointer select-none items-start gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      className="mt-0.5 accent-primary"
                      checked={onlyMatchingVehicle}
                      onChange={(e) => setOnlyMatchingVehicle(e.target.checked)}
                    />
                    <span>
                      Скрывать тех, у кого в парке заведомо нет «
                      {form.vehicleType}»
                      <span className="block text-[11px] text-muted-foreground/80">
                        Подрядчиков с незаполненным парком фильтр не прячет —
                        про них просто ничего не известно.
                      </span>
                    </span>
                  </label>
                )}
              </div>
            )}

            {/* Итог автоподбора — видно, сработал он или маршрут ещё не задан */}
            {(form.originCountry?.trim() ||
              form.destinationCountry?.trim()) && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2 text-xs">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Wand2 size={12} className="text-primary" />
                  {fullMatchIds.length > 0 ? (
                    <>
                      Подобрано{' '}
                      <b className="text-foreground">{fullMatchIds.length}</b>{' '}
                      по направлению {form.originCountry || '?'} →{' '}
                      {form.destinationCountry || '?'}
                    </>
                  ) : (
                    <>
                      По направлению {form.originCountry || '?'} →{' '}
                      {form.destinationCountry || '?'} совпадений нет — отметьте
                      вручную
                    </>
                  )}
                </span>
                {dismissed.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setDismissed(new Set())}
                    className="text-primary hover:underline"
                  >
                    Вернуть снятых ({dismissed.size})
                  </button>
                )}
              </div>
            )}

            {/* Действия над выбором */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">
                Выбрано: <b className="text-foreground">{selected.size}</b>
              </span>
              <button
                type="button"
                onClick={selectAllFull}
                disabled={stats.full === 0}
                className="rounded-lg border border-border px-2.5 py-1.5 text-xs transition-colors hover:bg-muted/50 disabled:opacity-40"
              >
                Выбрать всех подходящих ({stats.full})
              </button>
              <button
                type="button"
                onClick={clearSelection}
                disabled={selected.size === 0}
                title="Снять все галочки, в том числе проставленные автоподбором"
                className="flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs transition-colors hover:bg-muted/50 disabled:opacity-40"
              >
                <RotateCcw size={11} /> Снять все
              </button>
              <button
                type="button"
                onClick={() => setOnlySelected((v) => !v)}
                className={cn(
                  'rounded-lg border px-2.5 py-1.5 text-xs transition-colors',
                  onlySelected
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border hover:bg-muted/50',
                )}
              >
                Только выбранные
              </button>
            </div>

            {/* Список */}
            {suppliersLoading ? (
              <div className="space-y-2">
                {[0, 1, 2, 3].map((k) => (
                  <div
                    key={k}
                    className="h-16 animate-pulse rounded-xl border border-border bg-muted/40"
                  />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
                <Users size={24} className="mx-auto mb-2 opacity-30" />
                {suppliers.length === 0
                  ? 'Подрядчики не загрузились'
                  : 'Под эти условия никто не подходит'}
                {suppliers.length > 0 &&
                  (activeFilters > 0 || search.trim() || onlySelected) && (
                    <div className="mt-2">
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="text-xs text-primary hover:underline"
                      >
                        Сбросить фильтры
                      </button>
                    </div>
                  )}
              </div>
            ) : (
              <div className="space-y-2">
                {visibleSuppliers.map((m, k) => {
                  // Список уже отсортирован матчером: подходящие → частично →
                  // не подходят. Заголовок ставим там, где категория меняется.
                  const prev = k > 0 ? visibleSuppliers[k - 1].matchType : null;
                  return (
                    <div key={m.supplier.id} className="space-y-2">
                      {m.matchType !== prev && (
                        <div className="flex items-center gap-2 pt-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                          <span
                            className={cn(
                              'h-1.5 w-1.5 rounded-full',
                              MATCH_META[m.matchType].dot,
                            )}
                          />
                          {MATCH_META[m.matchType].label}
                          <span className="font-normal normal-case">
                            ·{' '}
                            {m.matchType === 'full'
                              ? stats.full
                              : m.matchType === 'partial'
                                ? stats.partial
                                : stats.none}
                          </span>
                        </div>
                      )}
                      <SupplierPick
                        item={m}
                        checked={selected.has(m.supplier.id)}
                        onToggle={() => toggle(m.supplier.id)}
                        vehicleType={form.vehicleType}
                      />
                    </div>
                  );
                })}
                {/* Подгрузка по прокрутке: подрядчиков сотни, и рисовать их
                    все разом незачем. */}
                <div ref={listEndRef} />
                {hasMoreSuppliers && (
                  <div className="py-2 text-center text-xs text-muted-foreground">
                    Показано {visibleSuppliers.length} из {filtered.length}…
                  </div>
                )}
              </div>
            )}
          </FormSection>

          {/* Та же закреплённая панель, что и на первом шаге. */}
          <div className="sticky bottom-0 z-20 -mx-1 flex flex-wrap items-center gap-3 border-t border-border bg-background/95 px-1 py-3 backdrop-blur">
            <button
              onClick={backToForm}
              className="flex h-11 items-center gap-1.5 rounded-lg border border-border px-3.5 text-sm font-medium transition-colors hover:bg-muted/50"
            >
              <ArrowLeft size={15} /> Назад
            </button>
            <button
              disabled={saving}
              onClick={submit}
              className="flex h-11 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40"
            >
              {saving ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <SendIcon size={15} />
              )}
              Создать запрос
            </button>
            <span className="min-w-0 flex-1 text-xs text-muted-foreground">
              {selected.size > 0
                ? `Выбрано подрядчиков: ${selected.size}. Отправка — на следующем экране.`
                : 'Можно создать и без подрядчиков — добавите позже.'}
            </span>
          </div>
        </>
      )}

      {/* Выбор сделки Битрикса: свои сверху — логист обычно берёт собственную,
          но должен видеть и остальные, чтобы подхватить работу коллеги. */}
      {dealsOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/30 flex items-start justify-center pt-16 px-4"
          onClick={() => setDealsOpen(false)}
        >
          <div
            className="w-full max-w-lg max-h-[70vh] flex flex-col bg-background rounded-xl shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4 border-b">
              <div>
                <h2 className="font-semibold text-sm">
                  Сделки на этапе «Расчет ставки»
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Из воронки вашего офиса. По номеру найдётся сделка с любого
                  этапа
                </p>
              </div>
              <button
                onClick={() => setDealsOpen(false)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-3 border-b">
              <div className="relative">
                <Search
                  size={13}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  className="pl-8 h-8 text-sm"
                  placeholder="Поиск по названию или номеру…"
                  value={dealSearch}
                  onChange={(e) => setDealSearch(e.target.value)}
                />
              </div>
            </div>

            <div className="overflow-y-auto flex-1">
              {dealsError && (
                <div className="p-4 text-sm text-red-700 bg-red-50">
                  {dealsError}
                </div>
              )}
              {deals == null && !dealsError && (
                <div className="py-10 text-center text-sm text-muted-foreground">
                  <Loader2 className="animate-spin mx-auto mb-2" size={18} />{' '}
                  Загрузка сделок…
                </div>
              )}
              {deals != null && visibleDeals.length === 0 && !dealsError && (
                <div className="py-6 text-center text-sm text-muted-foreground px-4">
                  {dealSearch.trim().length < 2 ? (
                    'Сделок на этапе «Расчет ставки» не найдено'
                  ) : searching ? (
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="animate-spin" size={14} /> Ищем в
                      Битриксе…
                    </span>
                  ) : foundDeals && foundDeals.length === 0 ? (
                    <>
                      Сделка не найдена в воронке вашего офиса.
                      <div className="text-xs mt-1">
                        Проверьте номер: сделки других офисов сюда не попадают.
                      </div>
                    </>
                  ) : (
                    'На этапе «Расчет ставки» такого нет — ищем дальше по воронке'
                  )}
                </div>
              )}

              {/* Найденные поиском: любой этап воронки, поэтому этап подписан. */}
              {visibleDeals.length === 0 &&
                foundDeals?.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => applyDeal(d.id)}
                    disabled={prefilling != null}
                    className="w-full text-left px-4 py-2.5 border-b last:border-b-0 hover:bg-muted/40 disabled:opacity-50 transition-colors"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium truncate">
                        {d.title}
                      </span>
                      {d.mine && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-primary/10 text-primary">
                          моя
                        </span>
                      )}
                      {prefilling === d.id && (
                        <Loader2 size={12} className="animate-spin shrink-0" />
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      #{d.id}
                      {d.stage && ` · ${d.stage}`}
                      {(d.origin || d.destination) &&
                        ` · ${d.origin ?? '?'} → ${d.destination ?? '?'}`}
                    </div>
                  </button>
                ))}
              {visibleDeals.map((d, i) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => applyDeal(d.id)}
                  disabled={prefilling != null}
                  className={cn(
                    'w-full text-left px-4 py-2.5 border-b last:border-b-0 hover:bg-muted/40 disabled:opacity-50 transition-colors',
                    // Граница между «своими» и остальными — чтобы было видно, где чужие.
                    i > 0 &&
                      visibleDeals[i - 1].mine &&
                      !d.mine &&
                      'border-t-2',
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium truncate">
                      {d.title}
                    </span>
                    {d.mine && (
                      <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-primary/10 text-primary">
                        моя
                      </span>
                    )}
                    {prefilling === d.id && (
                      <Loader2 size={12} className="animate-spin shrink-0" />
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    #{d.id}
                    {(d.origin || d.destination) &&
                      ` · ${d.origin ?? '?'} → ${d.destination ?? '?'}`}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
