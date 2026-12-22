import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Users,
  Send,
  Search,
  RefreshCw,
  Check,
  Loader2,
  Clock,
  Zap,
  Plus,
  Mail,
  Globe,
  ShieldCheck,
  PhoneCall,
  AlertTriangle,
  Trash2,
  EyeOff,
  X,
  ChevronDown,
  Truck,
  Building2,
} from 'lucide-react';
import {
  tenderApi,
  SupplierRow,
  SupplierOffice,
  TelegramAccountRow,
  CreateSupplierInput,
  ContactChannel,
  CONTACT_CHANNEL_LABELS,
  ContactLanguage,
  CONTACT_LANGUAGE_LABELS,
  DuplicateSupplierMatch,
  SupplierScorecard,
  VEHICLE_GROUPS_ALL,
} from '../lib/api';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { confirmOnStand } from '../lib/env';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';

const CHANNELS: ContactChannel[] = ['telegram', 'email', 'both'];
const LANGUAGES: ContactLanguage[] = ['RU', 'EN', 'UZ'];
const MODES: { value: string; label: string }[] = [
  { value: 'auto', label: 'Авто' },
  { value: 'rail', label: 'Ж/Д' },
  { value: 'air', label: 'Авиа' },
  { value: 'sea', label: 'Море' },
];
const MODE_LABEL: Record<string, string> = Object.fromEntries(
  MODES.map((m) => [m.value, m.label]),
);

/**
 * Парк подрядчика — тот же набор и те же группы, что в форме запроса
 * (VEHICLE_GROUPS_ALL в api.ts). Без контейнеров и сборного подрядчик не может
 * заявить, что их возит, и отбор под контейнерный запрос его не найдёт.
 */
const VEHICLE_GROUP_OPTIONS: {
  label: string;
  options: { value: string; label: string }[];
}[] = VEHICLE_GROUPS_ALL.map((g) => ({
  label: g.label,
  options: g.items.map((v) => ({ value: v, label: v })),
}));

/**
 * Справочник офисов для выбора в карточке подрядчика.
 *
 * Запрашивается обеими формами отдельно: список крошечный (десятки строк), а
 * тянуть его на страницу и прокидывать пропами через два уровня ради этого
 * незачем. Сбой молчит — без офисов форма остаётся рабочей, поле просто пустое.
 */
function useOffices(): SupplierOffice[] {
  const [offices, setOffices] = useState<SupplierOffice[]>([]);
  useEffect(() => {
    tenderApi.suppliers
      .offices()
      .then(setOffices)
      .catch(() => {});
  }, []);
  return offices;
}

/** Строка формы: канал, адрес и имя. */
type ContactDraft = { channel?: string; address: string; name?: string | null };

/**
 * Контакты подрядчика: канал, адрес и имя того, к кому обращаемся.
 *
 * Раньше адреса вписывали в одно поле через точку с запятой, и у 14 карточек
 * из 37 там лежало до пяти адресов. Имени не было вовсе, поэтому письмо
 * нельзя было начать с обращения, а ответ с неуказанного адреса не доходил.
 *
 * Порядок строк и есть роль: первая — основной получатель, к нему обращение
 * в тексте, остальные уходят в копию.
 */
function ContactsEditor({
  value,
  onChange,
}: {
  value: ContactDraft[];
  onChange: (v: ContactDraft[]) => void;
}) {
  const patch = (i: number, p: Partial<ContactDraft>) =>
    onChange(value.map((c, j) => (j === i ? { ...c, ...p } : c)));

  return (
    <div className="space-y-1.5">
      <Label>Контакты</Label>
      <div className="space-y-2">
        {value.map((c, i) => (
          <div key={i} className="flex gap-2 items-center">
            <select
              value={c.channel ?? 'email'}
              onChange={(e) => patch(i, { channel: e.target.value })}
              className="h-9 w-28 shrink-0 rounded-md border border-border bg-background px-2 text-sm outline-none"
            >
              <option value="email">Почта</option>
              <option value="telegram">Telegram</option>
              <option value="whatsapp">WhatsApp</option>
            </select>
            <Input
              value={c.address}
              onChange={(e) => patch(i, { address: e.target.value })}
              placeholder={
                (c.channel ?? 'email') === 'email'
                  ? 'mail@company.com'
                  : '@username'
              }
              className="flex-1"
            />
            <Input
              value={c.name ?? ''}
              onChange={(e) => patch(i, { name: e.target.value })}
              placeholder="Имя"
              className="w-36"
            />
            <button
              type="button"
              onClick={() => onChange(value.filter((_, j) => j !== i))}
              className="text-muted-foreground hover:text-foreground shrink-0 px-1"
              title="Убрать контакт"
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={() =>
          onChange([...value, { channel: 'email', address: '', name: '' }])
        }
        className="text-xs text-primary hover:underline"
      >
        + добавить контакт
      </button>
      <p className="text-xs text-muted-foreground">
        Письмо уходит первому в списке, он же получает обращение по имени;
        остальные стоят в копии. Имя можно не заполнять — тогда здороваемся без
        него.
      </p>
    </div>
  );
}

function TogglePicker({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const toggle = (m: string) =>
    onChange(value.includes(m) ? value.filter((v) => v !== m) : [...value, m]);
  return (
    <div className="flex gap-2 flex-wrap">
      {options.map((m) => (
        <button
          key={m.value}
          type="button"
          onClick={() => toggle(m.value)}
          className={cn(
            'px-2.5 py-1 rounded-lg text-xs font-medium border transition-all',
            value.includes(m.value)
              ? 'bg-primary text-primary-foreground border-primary'
              : 'border-border text-muted-foreground hover:bg-muted/50',
          )}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Тот же выбор чипами, но по группам с подписями. Плоским рядом четырнадцать
 * кузовов, контейнеров и сборного не читаются: глазу не за что зацепиться.
 */
function GroupedTogglePicker({
  groups,
  value,
  onChange,
}: {
  groups: { label: string; options: { value: string; label: string }[] }[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  return (
    <div className="space-y-2">
      {groups.map((g) => (
        <div key={g.label} className="space-y-1">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
            {g.label}
          </div>
          <TogglePicker options={g.options} value={value} onChange={onChange} />
        </div>
      ))}
    </div>
  );
}

/** «Китай - Узбекистан» → ['Китай', 'Узбекистан']; иначе null. */
function splitRoute(raw: string): [string, string] | null {
  const parts = raw
    .split(/\s*[-–—]\s*/)
    .map((v) => v.trim())
    .filter(Boolean);
  return parts.length === 2 ? [parts[0], parts[1]] : null;
}

/**
 * Направления подрядчика. Хранятся как строки «страна отправления - страна
 * назначения» и читаются НАПРАВЛЕННО: «Китай - Узбекистан» не значит, что
 * подрядчик едет обратно. Кто возит в обе стороны — получает две записи,
 * для этого галочка «и обратно».
 *
 * В базе остались записи старого формата: одиночные страны из импорта, без
 * указания пары. Направление из них не восстановить, поэтому они показываются
 * как есть с пометкой — логист заменит их при первой правке карточки.
 */
export interface RouteEditorHandle {
  /**
   * Довести набранную, но не добавленную пару в список и вернуть итог.
   *
   * Маршрут попадал в карточку только по кнопке «Добавить»: сотрудник
   * набирал «Китай → Узбекистан», жал «Сохранить», и набранное молча
   * пропадало. Так 35 из 82 карточек, заведённых вручную, остались без
   * маршрутов и перестали подбираться под запрос (замечено 03.12.2026).
   *
   * Возвращает список, а не полагается на onChange: состояние React
   * обновится только к следующему отрисовыванию, а отправлять надо сейчас.
   */
  flush: () => string[];
}

const RouteEditor = forwardRef<
  RouteEditorHandle,
  {
    value: string[];
    onChange: (v: string[]) => void;
    countries: string[];
  }
>(function RouteEditor({ value, onChange, countries }, ref) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [both, setBoth] = useState(false);

  /**
   * Приводим к написанию, которое уже встречается у других подрядчиков:
   * «китай» → «Китай». Иначе в фильтре по направлениям одна и та же страна
   * расползается на несколько пунктов — подбору всё равно, а логисту нет.
   * Своё написание придумывать не пытаемся: «ОАЭ» с заглавной превратилось бы
   * в «Оаэ».
   */
  const canonical = (name: string) =>
    countries.find((c) => c.toLowerCase() === name.toLowerCase()) ?? name;

  /** Список с набранной парой. Пара не набрана — список как был. */
  const withPending = (): string[] => {
    const a = canonical(from.trim());
    const b = canonical(to.trim());
    if (!a || !b) return value;
    const next = [...value];
    const push = (r: string) => {
      if (!next.some((x) => x.toLowerCase() === r.toLowerCase())) next.push(r);
    };
    push(`${a} - ${b}`);
    if (both) push(`${b} - ${a}`);
    return next;
  };

  const commit = (): string[] => {
    const next = withPending();
    if (next === value) return value;
    onChange(next);
    setFrom('');
    setTo('');
    setBoth(false);
    return next;
  };

  const add = () => {
    commit();
  };

  useImperativeHandle(ref, () => ({ flush: commit }));

  /** Набрано, но не добавлено — показываем прямо под полями. */
  const pending = from.trim() !== '' || to.trim() !== '';

  const listId = 'countries-datalist';

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <div className="rounded-md border border-border divide-y">
          {value.map((raw) => {
            const pair = splitRoute(raw);
            return (
              <div
                key={raw}
                className="flex items-center gap-2 px-2.5 py-1.5 text-sm"
              >
                {pair ? (
                  <span className="flex-1 truncate">
                    {pair[0]} <span className="text-muted-foreground">→</span>{' '}
                    {pair[1]}
                  </span>
                ) : (
                  <span className="flex-1 truncate text-amber-700">
                    {raw}
                    <span className="ml-1.5 text-[11px] text-muted-foreground">
                      старый формат, направление неизвестно
                    </span>
                  </span>
                )}
                <button
                  type="button"
                  aria-label={`Удалить маршрут ${raw}`}
                  onClick={() => onChange(value.filter((v) => v !== raw))}
                  className="shrink-0 text-muted-foreground hover:text-red-600"
                >
                  <X size={13} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <datalist id={listId}>
        {countries.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="h-8 w-36 text-sm"
          list={listId}
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
          placeholder="Откуда"
        />
        <span className="text-muted-foreground">→</span>
        <Input
          className="h-8 w-36 text-sm"
          list={listId}
          value={to}
          onChange={(e) => setTo(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
          placeholder="Куда"
        />
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
          <input
            type="checkbox"
            className="accent-primary"
            checked={both}
            onChange={(e) => setBoth(e.target.checked)}
          />
          и обратно
        </label>
        <button
          type="button"
          onClick={add}
          disabled={!from.trim() || !to.trim()}
          className="h-8 px-3 rounded-md border border-border text-sm hover:bg-muted disabled:opacity-40"
        >
          Добавить
        </button>
      </div>

      {pending && (
        <p className="text-xs text-amber-600">
          {from.trim() && to.trim()
            ? 'Маршрут ещё не в списке — нажмите «Добавить». При сохранении он добавится сам.'
            : 'Заполните обе страны, иначе маршрут не сохранится.'}
        </p>
      )}
    </div>
  );
});

/** Small segmented channel selector reused by create + bind panels. */
function ChannelSelect({
  value,
  onChange,
}: {
  value: ContactChannel;
  onChange: (c: ContactChannel) => void;
}) {
  return (
    <div className="flex gap-2">
      {CHANNELS.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onChange(c)}
          className={cn(
            'flex-1 px-2 py-1.5 rounded-lg text-xs font-medium border transition-all',
            value === c
              ? 'bg-primary text-primary-foreground border-primary'
              : 'border-border text-muted-foreground hover:bg-muted/50',
          )}
        >
          {CONTACT_CHANNEL_LABELS[c]}
        </button>
      ))}
    </div>
  );
}

/** Segmented language selector — the language outbound tender messages go out in. */
function LangSelect({
  value,
  onChange,
}: {
  value: ContactLanguage;
  onChange: (l: ContactLanguage) => void;
}) {
  return (
    <div className="flex gap-2">
      {LANGUAGES.map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => onChange(l)}
          className={cn(
            'flex-1 px-2 py-1.5 rounded-lg text-xs font-medium border transition-all',
            value === l
              ? 'bg-primary text-primary-foreground border-primary'
              : 'border-border text-muted-foreground hover:bg-muted/50',
          )}
        >
          {CONTACT_LANGUAGE_LABELS[l]}
        </button>
      ))}
    </div>
  );
}

/**
 * Можно ли вообще написать подрядчику. Для Telegram юзербот умеет писать только
 * по @username: одного числового ID мало — нужен access hash, который выдаётся
 * при поиске по телефону или после входящего сообщения.
 */
/**
 * Есть ли вообще способ связаться. Достижимость в Telegram — это @username ИЛИ
 * успешный поиск по телефону: последний импортирует контакт и даёт access_hash,
 * после чего мы пишем по числовому ID. Из 70 найденных публичный username есть
 * у 34 — приравнивать «нет username» к «нет связи» значит зря пугать логиста.
 */
function hasNoContact(s: SupplierRow): boolean {
  const tgOk = !!s.telegramUsername || !!s.telegramResolved;
  const mailOk = !!s.email;
  if (s.contactChannel === 'email') return !mailOk;
  if (s.contactChannel === 'both') return !tgOk && !mailOk;
  return !tgOk;
}

/**
 * Почему именно нет связи — раньше любая причина показывалась одной фразой
 * «не найден в Telegram», хотя «ещё не проверяли» и «нашли, но номер уже
 * привязан к другому Telegram-аккаунту» требуют разных действий от логиста.
 */
function noContactReason(s: SupplierRow): string {
  if (!s.phone) return 'нет способа связи: добавьте телефон';
  switch (s.telegramResolveStatus) {
    case 'id_mismatch':
      return 'номер найден в Telegram, но привязан к другому аккаунту — проверьте номер';
    case 'not_found':
      return 'номер скрыт настройками приватности в Telegram';
    case 'duplicate':
      return (
        s.telegramResolveNote ||
        'этот Telegram уже привязан к другому подрядчику'
      );
    case 'error':
      return 'ошибка проверки — попробуйте «Найти по телефонам» ещё раз';
    default:
      return 'ещё не проверяли — нажмите «Найти по телефонам»';
  }
}

const MATCH_FIELD_LABEL: Record<
  DuplicateSupplierMatch['matchedOn'][number],
  string
> = {
  name: 'название',
  phone: 'телефон',
  email: 'email',
  telegramUsername: '@username',
};

/**
 * Список похожих подрядчиков перед сохранением — общий для формы создания и
 * панели правки. Показывает, ПО ЧЕМУ именно совпало: логисту нужно видеть
 * телефон/почту, а не только имя, чтобы понять, реальный это дубль или нет.
 */
function DuplicateWarning({
  duplicates,
  onConfirm,
  onCancel,
  busy,
}: {
  duplicates: DuplicateSupplierMatch[];
  onConfirm: () => void;
  onCancel: () => void;
  busy: boolean;
}) {
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2">
      <div className="flex items-center gap-1.5 text-sm font-medium text-amber-800">
        <AlertTriangle size={14} className="shrink-0" /> Похоже, такой подрядчик
        уже есть
      </div>
      <div className="space-y-1.5">
        {duplicates.map((d) => (
          <div
            key={d.id}
            className="text-xs bg-white/70 rounded-md border border-amber-200 px-2.5 py-1.5"
          >
            <div className="font-medium">{d.name}</div>
            <div className="text-muted-foreground">
              совпадает:{' '}
              {d.matchedOn
                .map(
                  (f: DuplicateSupplierMatch['matchedOn'][number]) =>
                    MATCH_FIELD_LABEL[f],
                )
                .join(', ')}
              {d.phone && ` · ${d.phone}`}
              {d.email && ` · ${d.email}`}
              {d.telegramUsername && ` · @${d.telegramUsername}`}
            </div>
          </div>
        ))}
      </div>
      <div className="flex gap-2 pt-0.5">
        <button
          onClick={onConfirm}
          disabled={busy}
          className="flex-1 px-3 py-1.5 rounded-md bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 disabled:opacity-40 transition-colors"
        >
          Это другой подрядчик — сохранить
        </button>
        <button
          onClick={onCancel}
          disabled={busy}
          className="px-3 py-1.5 rounded-md border border-amber-300 text-xs hover:bg-amber-100 transition-colors"
        >
          Отмена, поправлю
        </button>
      </div>
    </div>
  );
}

/**
 * Цвет рейтинга надёжности. Отсутствие рейтинга (null) — это «не проверен», а не
 * «плохой»: новичок без истории не должен выглядеть хуже, чем сорвавший рейс.
 */
function reliabilityCls(score: number): string {
  if (score >= 80) return 'bg-green-50 text-green-700 border-green-200';
  if (score >= 50) return 'bg-amber-50 text-amber-700 border-amber-200';
  return 'bg-red-50 text-red-700 border-red-200';
}

/**
 * Цвет полосы надёжности — те же пороги, что у плашки: шкала и число не должны
 * расходиться в оценке. Сам расчёт надёжности живёт на бэкенде и не трогается.
 */
function reliabilityBarCls(score: number): string {
  if (score >= 80) return 'bg-green-600';
  if (score >= 50) return 'bg-amber-500';
  return 'bg-red-600';
}

function slaLabel(s: SupplierRow): string | null {
  if (s.responseRate == null && s.avgResponseTimeSec == null) return null;
  const parts: string[] = [];
  if (s.responseRate != null)
    parts.push(`${Math.round(s.responseRate)}% ответов`);
  if (s.avgResponseTimeSec != null) {
    const min = Math.round(s.avgResponseTimeSec / 60);
    parts.push(min < 60 ? `~${min} мин` : `~${Math.round(min / 60)} ч`);
  }
  return parts.join(' · ');
}

export default function ContractorsPage() {
  const [rows, setRows] = useState<SupplierRow[]>([]);
  const [accounts, setAccounts] = useState<TelegramAccountRow[]>([]);
  const [search, setSearch] = useState('');
  /** Отбор по офису. Пусто — показываем всех: разделение мягкое. */
  const [office, setOffice] = useState('');
  /**
   * Показывать ли скрытых из работы.
   *
   * По умолчанию нет: их 148 из 194, и в общем списке они утопили бы тех, с
   * кем работают. Галочка нужна, чтобы вернуть подрядчика — иначе он не виден
   * нигде и вернуть его нечем.
   */
  const [withArchived, setWithArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<SupplierRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [resolveInfo, setResolveInfo] = useState<string | null>(null);
  /** id подрядчика, для которого сейчас идёт ручное подтверждение номера. */
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  /** Быстрые фильтры: всё | доступные | без связи | без направлений. */
  const [tab, setTab] = useState<'all' | 'ready' | 'nocontact' | 'nodir'>(
    'all',
  );
  const [dir, setDir] = useState('');
  /** Только что добавленный — держим наверху, иначе он тонет среди сотни. */
  const [justAdded, setJustAdded] = useState<string | null>(null);

  const load = (includeArchived = withArchived) => {
    setLoading(true);
    tenderApi.suppliers
      .list(undefined, includeArchived)
      .then(setRows)
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    load();
    tenderApi.telegramAccounts
      .list()
      .then(setAccounts)
      .catch(() => {});
  }, []);

  /** Список направлений для фильтра — берём из самих подрядчиков. */
  const allDirections = useMemo(() => {
    const set = new Set<string>();
    rows.forEach((c) => c.directions.forEach((d) => set.add(d)));
    return [...set].sort((a, b) => a.localeCompare(b, 'ru'));
  }, [rows]);

  /**
   * Страны для подсказок в редакторе маршрутов. Справочника стран нет, поэтому
   * собираем из уже введённого — так «Узбекистан» не превратится в «узбекистан»
   * и «Узбекистaн» с латинской «a».
   */
  const allCountries = useMemo(() => {
    const set = new Set<string>();
    rows.forEach((c) =>
      c.directions.forEach((d) => {
        const pair = splitRoute(d);
        if (pair) {
          set.add(pair[0]);
          set.add(pair[1]);
        } else if (d.trim()) {
          set.add(d.trim());
        }
      }),
    );
    return [...set].sort((a, b) => a.localeCompare(b, 'ru'));
  }, [rows]);

  /**
   * Офисы для фильтра берём из самих карточек, а не из справочника: офисов в
   * 1С больше тридцати, и выбирать среди пустых незачем. Пункт «без офиса»
   * нужен отдельно — именно он показывает, кому офис ещё не проставили.
   */
  const allOffices = useMemo(() => {
    const byId = new Map<string, string>();
    for (const c of rows)
      for (const o of c.offices ?? []) byId.set(o.id, o.name);
    return [...byId].sort((a, b) => a[1].localeCompare(b[1], 'ru'));
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    // Телефон логист помнит цифрами, а записан он с плюсом и скобками —
    // сравниваем только цифры, иначе поиск по номеру не работает.
    const digits = q.replace(/\D/g, '');
    let out = rows;

    if (q) {
      out = out.filter((c) => {
        const haystack = [
          c.name,
          c.telegramUsername ?? '',
          c.email ?? '',
          c.country ?? '',
          ...c.directions,
        ]
          .join(' ')
          .toLowerCase();
        if (haystack.includes(q)) return true;
        return (
          digits.length >= 3 &&
          (c.phone ?? '').replace(/\D/g, '').includes(digits)
        );
      });
    }

    if (dir) out = out.filter((c) => c.directions.includes(dir));
    if (office === 'none')
      out = out.filter((c) => (c.offices ?? []).length === 0);
    else if (office)
      out = out.filter((c) => (c.offices ?? []).some((o) => o.id === office));
    if (tab === 'ready') out = out.filter((c) => !hasNoContact(c));
    if (tab === 'nocontact') out = out.filter(hasNoContact);
    if (tab === 'nodir') out = out.filter((c) => c.directions.length === 0);

    // Новый подрядчик — наверх: сразу после создания его надо дозаполнить,
    // а в алфавитном списке из сотни он теряется мгновенно.
    if (justAdded) {
      const i = out.findIndex((c) => c.id === justAdded);
      if (i > 0) out = [out[i], ...out.slice(0, i), ...out.slice(i + 1)];
    }
    return out;
  }, [rows, search, dir, office, tab, justAdded]);

  const { visible: visibleSuppliers, ref } = useInfiniteScroll(
    filtered,
    `${search}|${tab}|${dir}|${office}`,
  );

  const noContact = rows.filter(hasNoContact).length;
  const needResolve = rows.filter(
    (c) => c.phone && !c.telegramUsername && !c.telegramResolved,
  ).length;

  /**
   * Ищет подрядчиков в Telegram по телефонам. Массовый импорт контактов Telegram
   * считает спам-поведением, поэтому первый прогон стоит делать на нескольких.
   */
  const resolvePhones = async () => {
    if (
      !confirmOnStand(
        'Номера будут добавлены в контакты рабочего Telegram-аккаунта — массовый импорт Telegram считает спамом.',
      )
    )
      return;
    setResolving(true);
    setResolveInfo(null);
    try {
      const r = await tenderApi.suppliers.resolveByPhone();
      const s = r.summary;
      const dup = r.results.find((x) => x.status === 'duplicate');
      // Ограничение Telegram показываем первым и отдельно: это не деталь итога,
      // а причина, по которой жать кнопку снова нельзя.
      if (r.flood) {
        setResolveInfo(r.flood);
        load();
        return;
      }
      setResolveInfo(
        `Проверено ${s.total}: найдено ${s.resolved} (username ${s.withUsername}), ` +
          `скрыто приватностью ${s.notFound}, чужой номер ${s.idMismatch}` +
          (s.duplicate ? `, дубль ${s.duplicate}` : '') +
          (s.errors ? `, ошибок ${s.errors}` : '') +
          (dup?.note ? ` — ${dup.note}` : ''),
      );
      load();
    } catch (e) {
      setResolveInfo((e as Error).message);
    } finally {
      setResolving(false);
    }
  };

  /**
   * Логист вручную подтверждает: номер принадлежит именно этому подрядчику,
   * даже если сохранённый Telegram-ID устарел. Разрешение идёт заново, без
   * сверки со старым ID — то же, что и обычный поиск, просто без охранника.
   */
  const confirmTelegram = async (supplierId: string) => {
    setConfirmingId(supplierId);
    try {
      const { result, supplier } =
        await tenderApi.suppliers.confirmTelegram(supplierId);
      setRows((prev) => prev.map((r) => (r.id === supplierId ? supplier : r)));
      if (selected?.id === supplierId) setSelected(supplier);
      if (result.status !== 'resolved') {
        setResolveInfo(
          `«${supplier.name}»: ${
            result.status === 'not_found'
              ? 'номер скрыт настройками приватности'
              : result.status === 'duplicate'
                ? result.note ||
                  'этот Telegram уже привязан к другому подрядчику'
                : 'проверка не удалась, попробуйте ещё раз'
          }`,
        );
      }
    } catch (e) {
      setResolveInfo((e as Error).message);
    } finally {
      setConfirmingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold">Подрядчики</h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            {loading ? 'Загрузка…' : `${rows.length} компаний`}
            {!loading && noContact > 0 && (
              <span className="text-amber-700">
                {' '}
                · без способа связи {noContact}
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => load()}
            className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1.5"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
          {needResolve > 0 && (
            <button
              onClick={resolvePhones}
              disabled={resolving}
              title="Telegram найдёт подрядчиков по номеру и вернёт @username — после этого им можно писать"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-xs font-medium hover:bg-muted/50 disabled:opacity-40 transition-colors"
            >
              {resolving ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <PhoneCall size={13} />
              )}
              Найти по телефонам ({needResolve})
            </button>
          )}
          <button
            onClick={() => setCreating(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90 transition-colors"
          >
            <Plus size={13} /> Добавить подрядчика
          </button>
        </div>
      </div>

      {resolveInfo && (
        <div className="rounded-lg border bg-muted/40 px-4 py-2.5 text-xs">
          {resolveInfo}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-80">
          <Search
            size={13}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            className="pl-8 h-8 text-sm"
            placeholder="Название, @username, телефон, страна, направление…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {/* Разрезы, по которым логист ищет чаще всего. Счётчики сразу говорят,
            сколько подрядчиков в каждом — не приходится проверять вслепую. */}
        {(
          [
            ['all', 'Все', rows.length],
            ['ready', 'Со связью', rows.length - noContact],
            ['nocontact', 'Без связи', noContact],
            [
              'nodir',
              'Без направлений',
              rows.filter((c) => c.directions.length === 0).length,
            ],
          ] as const
        ).map(([key, label, count]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={cn(
              'px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors',
              tab === key
                ? 'bg-primary text-primary-foreground border-primary'
                : 'border-border hover:bg-muted/50',
            )}
          >
            {label} <span className="opacity-70">{count}</span>
          </button>
        ))}

        {allDirections.length > 0 && (
          <select
            value={dir}
            onChange={(e) => setDir(e.target.value)}
            className="h-8 rounded-md border border-border bg-background px-2 text-xs outline-none"
          >
            <option value="">Любое направление</option>
            {allDirections.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        )}

        <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
          <input
            type="checkbox"
            checked={withArchived}
            onChange={(e) => {
              setWithArchived(e.target.checked);
              load(e.target.checked);
            }}
            className="accent-primary"
          />
          Показать скрытых
        </label>

        <select
          value={office}
          onChange={(e) => setOffice(e.target.value)}
          className="h-8 rounded-md border border-border bg-background px-2 text-xs outline-none"
        >
          <option value="">Любой офис</option>
          {allOffices.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
          <option value="none">Без офиса</option>
        </select>

        {(search || dir || office || tab !== 'all') && (
          <button
            onClick={() => {
              setSearch('');
              setDir('');
              setOffice('');
              setTab('all');
            }}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Сбросить
          </button>
        )}

        <span className="text-xs text-muted-foreground ml-auto">
          показано {filtered.length} из {rows.length}
        </span>
      </div>

      {!loading && filtered.length === 0 && (
        <div className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
          Ничего не нашлось. Попробуйте часть названия, номер телефона или
          сбросьте фильтры.
        </div>
      )}

      <div
        className="grid gap-3"
        style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}
      >
        {visibleSuppliers.map((c) => {
          const sla = slaLabel(c);
          return (
            <Card
              key={c.id}
              size="sm"
              className={cn(
                'cursor-pointer transition-shadow hover:ring-foreground/20',
                selected?.id === c.id && 'ring-2 ring-primary',
                justAdded === c.id && 'ring-2 ring-green-500',
              )}
              onClick={() => setSelected(c)}
            >
              <CardContent>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-sm truncate">
                      {c.name}
                      {justAdded === c.id && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-green-100 text-green-700 text-[10px] font-medium align-middle">
                          новый
                        </span>
                      )}
                      {/* Скрытые видны только с галочкой, и их надо отличать
                          с первого взгляда: в подбор они не попадают. */}
                      {c.archived && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 text-[10px] font-medium align-middle">
                          скрыт
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {c.country ?? '—'}
                    </div>
                    {/*
                      Офисы, работающие с подрядчиком. Метка, а не ограничение:
                      пустой список значит «офис не проставлен», и такие видны
                      всем. Показываем только когда есть что показать — пустая
                      строка у 194 карточек из 194 не значила бы ничего.
                    */}
                    {(c.offices ?? []).length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {(c.offices ?? []).map((o) => (
                          <span
                            key={o.id}
                            className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-medium"
                            title={`Офис: ${o.name}`}
                          >
                            {o.name}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="shrink-0 flex flex-col items-end gap-1">
                    <span className="px-1.5 py-0.5 rounded bg-muted text-xs text-muted-foreground">
                      {CONTACT_CHANNEL_LABELS[c.contactChannel] ??
                        c.contactChannel}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-primary/10 text-xs text-primary font-medium">
                      {c.preferredLanguage}
                    </span>
                  </div>
                </div>
                <div className="mt-2 pt-2 border-t text-xs text-muted-foreground space-y-1">
                  {/* Направления показываем всегда: пустые сразу видно — такие не подберутся автоматически */}
                  <div
                    className={cn(
                      'flex items-start gap-1',
                      c.directions.length === 0 && 'text-amber-600',
                    )}
                  >
                    <Globe size={11} className="mt-0.5 shrink-0" />
                    <span className="truncate">
                      {c.directions.length > 0
                        ? c.directions.join(', ')
                        : 'направления не заданы'}
                      {c.transportModes.length > 0 &&
                        ` · ${c.transportModes.map((m) => MODE_LABEL[m] ?? m).join('/')}`}
                      {(c.vehicleTypes ?? []).length > 0 &&
                        ` · ${(c.vehicleTypes ?? []).join('/')}`}
                    </span>
                  </div>
                  {c.telegramUsername && (
                    <div className="flex items-center gap-1 text-blue-600">
                      <Send size={11} /> @{c.telegramUsername.replace('@', '')}
                    </div>
                  )}
                  {hasNoContact(c) && (
                    <div className="flex items-start gap-1 text-amber-700">
                      <AlertTriangle size={11} className="mt-0.5 shrink-0" />
                      <span className="min-w-0">
                        {noContactReason(c)}
                        {/* Telegram нашёл владельца номера, но он не тот, что записан
                            у нас — здесь нужно решение человека, а не автоматика. */}
                        {(c.telegramResolveStatus === 'id_mismatch' ||
                          c.telegramResolveStatus === 'duplicate') && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              void confirmTelegram(c.id);
                            }}
                            disabled={confirmingId === c.id}
                            className="ml-1.5 underline decoration-dotted hover:text-amber-900 disabled:opacity-50"
                          >
                            {confirmingId === c.id
                              ? 'обновляю…'
                              : 'это точно он — обновить'}
                          </button>
                        )}
                      </span>
                    </div>
                  )}
                  {c.email && (
                    <div className="flex items-center gap-1">
                      <Mail size={11} /> {c.email}
                    </div>
                  )}
                  {c.phone && (
                    <div className="flex items-center gap-1">
                      <PhoneCall size={11} /> {c.phone}
                    </div>
                  )}
                  {sla && (
                    <div className="flex items-center gap-1">
                      <Zap size={11} /> {sla}
                    </div>
                  )}
                  {/* Надёжность: считается по выполненным подтверждениям, поэтому
                      у новых подрядчиков честно пусто, а не ноль. */}
                  {c.scorecard && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <ShieldCheck size={11} className="shrink-0" />
                      {c.scorecard.reliability != null ? (
                        <span
                          className={cn(
                            'px-1.5 py-0.5 rounded text-[10px] font-medium border',
                            reliabilityCls(c.scorecard.reliability),
                          )}
                        >
                          надёжность {c.scorecard.reliability}
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded text-[10px] bg-muted text-muted-foreground border">
                          не проверен
                        </span>
                      )}
                      <span className="truncate">{c.scorecard.note}</span>
                    </div>
                  )}
                  {c.scorecard &&
                    (c.scorecard.invites > 0 || c.scorecard.wins > 0) && (
                      <div className="text-[11px] text-muted-foreground/80">
                        приглашений {c.scorecard.invites} · ответов{' '}
                        {c.scorecard.replies} · перевозок {c.scorecard.wins}
                        {c.scorecard.breaks > 0 && (
                          <span className="text-red-600">
                            {' '}
                            · срывов {c.scorecard.breaks}
                          </span>
                        )}
                      </div>
                    )}
                </div>
              </CardContent>
            </Card>
          );
        })}
        {!loading && filtered.length === 0 && (
          <div className="col-span-full py-12 text-center text-sm text-muted-foreground">
            <Users size={26} className="mx-auto mb-2 opacity-30" /> Подрядчики
            не найдены
          </div>
        )}
      </div>
      {/* Don`t remove, it`s need for intersection observer */}
      <div ref={ref} />

      {selected && (
        <BindPanel
          supplier={selected}
          accounts={accounts}
          countries={allCountries}
          onClose={() => setSelected(null)}
          onSaved={(updated) => {
            setRows((prev) =>
              prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)),
            );
            setSelected(null);
          }}
          onDeleted={(id) => {
            setRows((prev) => prev.filter((r) => r.id !== id));
            setSelected(null);
          }}
        />
      )}

      {creating && (
        <CreateSupplierPanel
          countries={allCountries}
          onClose={() => setCreating(false)}
          onCreated={(row) => {
            setRows((prev) => [row, ...prev]);
            setCreating(false);
            // Новый подрядчик закрепляется наверху с пометкой и сразу
            // открывается на правку: без направлений и телефона он бесполезен —
            // в автоподбор не попадёт и написать ему будет нечем.
            setJustAdded(row.id);
            setSearch('');
            setDir('');
            setTab('all');
            setSelected(row);
          }}
        />
      )}
    </div>
  );
}

/**
 * Модальное окно по центру экрана.
 *
 * Было выдвижной панелью шириной 384 px у правого края: карточка подрядчика
 * туда не помещалась — маршруты, четырнадцать видов транспорта и офисы
 * вставали одним столбцом, и до «Сохранить» приходилось прокручивать дважды.
 * По центру и шире это один экран, а шапка и кнопка сохранения не уезжают
 * вместе с содержимым.
 */
function CenteredModal({
  title,
  badge,
  width = 'max-w-2xl',
  footer,
  onClose,
  children,
}: {
  title: string;
  badge?: React.ReactNode;
  width?: string;
  footer?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}) {
  // Esc закрывает: окно перекрывает экран целиком, и путь мышью до крестика в
  // углу — лишняя работа там, где клавиша уже под рукой.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className={cn(
          'flex max-h-[90vh] w-full flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl',
          width,
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b bg-card px-6 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-base font-semibold">{title}</h2>
            {badge}
          </div>
          <button
            onClick={onClose}
            aria-label="Закрыть"
            className="text-muted-foreground hover:text-foreground shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 sm:p-6">{children}</div>

        {footer && <div className="border-t bg-card px-6 py-3.5">{footer}</div>}
      </div>
    </div>
  );
}

function CreateSupplierPanel({
  countries,
  onClose,
  onCreated,
}: {
  countries: string[];
  onClose: () => void;
  onCreated: (s: SupplierRow) => void;
}) {
  const [form, setForm] = useState<CreateSupplierInput>({
    name: '',
    contactChannel: 'telegram',
    preferredLanguage: 'RU',
  });
  const [directions, setDirections] = useState<string[]>([]);
  // Набранный, но не добавленный маршрут доводим сами: без этого он пропадал
  // молча, и подрядчик оставался без направлений.
  const routes = useRef<RouteEditorHandle>(null);
  const [modes, setModes] = useState<string[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<string[]>([]);
  const offices = useOffices();
  const [officeIds, setOfficeIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Похожие подрядчики, найденные сервером — ждут подтверждения логиста. */
  const [duplicates, setDuplicates] = useState<DuplicateSupplierMatch[] | null>(
    null,
  );

  const set = (patch: Partial<CreateSupplierInput>) =>
    setForm((f) => ({ ...f, ...patch }));

  const save = async (force = false) => {
    if (!form.name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      // Trim empties so the backend stores nulls, not blank strings.
      const payload: CreateSupplierInput = {
        name: form.name.trim(),
        contactChannel: form.contactChannel,
        preferredLanguage: form.preferredLanguage,
        directions: routes.current?.flush() ?? directions,
        transportModes: modes,
        vehicleTypes,
        officeIds,
        force,
      };
      (
        [
          'telegramUsername',
          'telegramUserId',
          'country',
          'phone',
          'email',
          'inn',
          'code',
        ] as const
      ).forEach((k) => {
        if (form[k]?.trim()) payload[k] = form[k]!.trim();
      });
      const res = await tenderApi.suppliers.create(payload);
      if (res.status === 'duplicates') {
        setDuplicates(res.duplicates);
        setSaving(false);
        return;
      }
      onCreated(res.supplier);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  return (
    <CenteredModal title="Новый подрядчик" width="max-w-3xl" onClose={onClose}>
      <div className="space-y-5">
        {/* Кто это и где сидит. */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Название *</Label>
            <Input
              value={form.name}
              onChange={(e) => set({ name: e.target.value })}
              placeholder="ТрансЛогист ООО"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Страна</Label>
            <Input
              value={form.country ?? ''}
              onChange={(e) => set({ country: e.target.value })}
              placeholder="Казахстан"
            />
          </div>

          <div className="space-y-1.5">
            <Label>ИНН</Label>
            <Input
              value={form.inn ?? ''}
              onChange={(e) => set({ inn: e.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <Label>Код компании</Label>
            <Input
              value={form.code ?? ''}
              onChange={(e) => set({ code: e.target.value })}
            />
          </div>
        </div>

        {/* Как с ним связываться. */}
        <div className="pt-4 border-t grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Канал связи</Label>
            <ChannelSelect
              value={form.contactChannel ?? 'telegram'}
              onChange={(c) => set({ contactChannel: c })}
            />
            <p className="text-xs text-muted-foreground">
              По этому каналу пойдёт рассылка тендеров. Для «Почта» заполните
              email, для Telegram — @username.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label>Язык общения</Label>
            <LangSelect
              value={form.preferredLanguage ?? 'RU'}
              onChange={(l) => set({ preferredLanguage: l })}
            />
            <p className="text-xs text-muted-foreground">
              Запросы, напоминания и уведомления будут уходить на этом языке.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label>Telegram @username</Label>
            <Input
              value={form.telegramUsername ?? ''}
              onChange={(e) => set({ telegramUsername: e.target.value })}
              placeholder="@contractor"
            />
            <p className="text-xs text-muted-foreground">
              Нужно для первого контакта в Telegram.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label>Telegram ID (числовой)</Label>
            <Input
              value={form.telegramUserId ?? ''}
              onChange={(e) => set({ telegramUserId: e.target.value })}
              placeholder="напр. 123456789"
            />
            <p className="text-xs text-muted-foreground">
              Если знаете ID — впишите, тогда ответы сопоставятся сразу.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label>Телефон</Label>
            <Input
              value={form.phone ?? ''}
              onChange={(e) => set({ phone: e.target.value })}
              placeholder="+7…"
            />
          </div>

          {/* Контакты занимают всю ширину: в них две колонки своих. */}
          <div className="sm:col-span-2">
            <ContactsEditor
              value={form.contacts ?? []}
              onChange={(contacts) => set({ contacts })}
            />
          </div>
        </div>

        {/* Чем и куда возит — широкие поля, им нужна вся ширина окна. */}
        <div className="pt-4 border-t space-y-4">
          <div className="space-y-1.5">
            <Label>Маршруты</Label>
            <RouteEditor
              ref={routes}
              value={directions}
              onChange={setDirections}
              countries={countries}
            />
            <p className="text-xs text-muted-foreground">
              Страна отправления → страна назначения. По ним запрос подбирает
              подрядчиков. Направление учитывается: если возит и обратно —
              отметьте «и обратно».
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Типы перевозки</Label>
              <TogglePicker options={MODES} value={modes} onChange={setModes} />
            </div>

            <div className="space-y-1.5">
              <Label>Офисы</Label>
              <TogglePicker
                options={offices.map((o) => ({ value: o.id, label: o.name }))}
                value={officeIds}
                onChange={setOfficeIds}
              />
              <p className="text-xs text-muted-foreground">
                Метка и фильтр: подрядчик остаётся виден всем, но его можно
                отобрать по офису. Офисов можно выбрать несколько.
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Виды транспорта</Label>
            <GroupedTogglePicker
              groups={VEHICLE_GROUP_OPTIONS}
              value={vehicleTypes}
              onChange={setVehicleTypes}
            />
            <p className="text-xs text-muted-foreground">
              Кузова, контейнеры, сборный груз. По ним запрос отбирает
              подрядчиков под нужный транспорт. Пусто — подрядчик остаётся в
              списке, просто не отфильтруется.
            </p>
          </div>
        </div>

        {error && <div className="text-xs text-red-600">{error}</div>}

        {duplicates && (
          <DuplicateWarning
            duplicates={duplicates}
            busy={saving}
            onConfirm={() => save(true)}
            onCancel={() => setDuplicates(null)}
          />
        )}

        {!duplicates && (
          <button
            onClick={() => save(false)}
            disabled={!form.name.trim() || saving}
            className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 disabled:opacity-40 transition-colors"
          >
            {saving ? (
              <Loader2 size={15} className="animate-spin" />
            ) : (
              <Plus size={15} />
            )}{' '}
            Создать подрядчика
          </button>
        )}
      </div>
    </CenteredModal>
  );
}

/**
 * Раздел карточки подрядчика: белая плита с заголовком на светлой подложке
 * окна. Раньше всё содержимое шло сплошным столбцом с тонкими разделителями, и
 * глазу не за что было зацепиться — где кончается связь и начинается география,
 * читалось только по подписям полей.
 */
function Section({
  title,
  icon,
  hint,
  children,
}: {
  title: string;
  icon?: React.ReactNode;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="mb-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          {icon}
          {title}
        </h3>
        {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * Офисы подрядчика: поиск, выбранные отдельно, остальные списком с прокруткой.
 *
 * Плоский ряд чипов по всему справочнику занимал пол-окна, а чтобы снять один
 * офис, логист глазами искал его среди всех. Названия офисов здесь только
 * читаются: справочник ведётся в другом месте, и править его отсюда нельзя.
 */
function OfficePicker({
  offices,
  value,
  onChange,
}: {
  offices: SupplierOffice[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const selected = offices.filter((o) => value.includes(o.id));
  const list = offices.filter((o) => !q || o.name.toLowerCase().includes(q));
  const toggle = (id: string) =>
    onChange(
      value.includes(id) ? value.filter((v) => v !== id) : [...value, id],
    );

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {value.length > 0 ? `Выбрано: ${value.length}` : 'Офис не выбран'}
        </span>
        {value.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="text-[11px] text-muted-foreground hover:text-foreground"
          >
            снять все
          </button>
        )}
      </div>

      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((o) => (
            <button
              key={o.id}
              type="button"
              onClick={() => toggle(o.id)}
              title={`Убрать ${o.name}`}
              className="inline-flex items-center gap-1 rounded-lg border border-primary bg-primary px-2 py-1 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              {o.name}
              <X size={11} />
            </button>
          ))}
        </div>
      )}

      <div className="relative">
        <Search
          size={13}
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Поиск офиса"
          className="h-10 pl-7"
        />
      </div>

      <div className="max-h-48 overflow-y-auto rounded-lg border border-border divide-y">
        {list.length === 0 && (
          <p className="px-2.5 py-2 text-xs text-muted-foreground">
            {offices.length === 0
              ? 'Справочник офисов не загрузился — выбор сохранится как есть.'
              : 'Ничего не найдено.'}
          </p>
        )}
        {list.map((o) => {
          const on = value.includes(o.id);
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => toggle(o.id)}
              className={cn(
                'flex w-full items-center gap-2 px-2.5 py-2 text-left text-sm transition-colors',
                on ? 'bg-primary/5' : 'hover:bg-muted/50',
              )}
            >
              <span
                className={cn(
                  'flex h-4 w-4 shrink-0 items-center justify-center rounded border',
                  on
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border',
                )}
              >
                {on && <Check size={11} />}
              </span>
              <span className="truncate">{o.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Виды транспорта по категориям со сворачиванием. Значения и их написание те
 * же, что в запросе ставок (VEHICLE_GROUPS_ALL) — иначе отбор подрядчика под
 * контейнерный запрос перестанет его находить.
 *
 * Открыты сразу те категории, где у подрядчика что-то отмечено: четырнадцать
 * кузовов, контейнеров и сборного одним полотном читаются как свалка, а
 * свёрнутые наглухо прячут то, что уже выбрано.
 */
function VehicleAccordion({
  groups,
  value,
  onChange,
}: {
  groups: { label: string; options: { value: string; label: string }[] }[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const [open, setOpen] = useState<string[]>(() => {
    const withPicked = groups
      .filter((g) => g.options.some((o) => value.includes(o.value)))
      .map((g) => g.label);
    return withPicked.length > 0
      ? withPicked
      : groups.slice(0, 1).map((g) => g.label);
  });

  const toggleGroup = (label: string) =>
    setOpen((prev) =>
      prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label],
    );

  return (
    <div className="space-y-2">
      {groups.map((g) => {
        const picked = g.options.filter((o) => value.includes(o.value)).length;
        const isOpen = open.includes(g.label);
        return (
          <div key={g.label} className="rounded-lg border border-border">
            <button
              type="button"
              onClick={() => toggleGroup(g.label)}
              aria-expanded={isOpen}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-muted/40"
            >
              <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {g.label}
              </span>
              <span className="flex items-center gap-2">
                {picked > 0 && (
                  <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                    {picked}
                  </span>
                )}
                <ChevronDown
                  size={14}
                  className={cn(
                    'text-muted-foreground transition-transform',
                    isOpen && 'rotate-180',
                  )}
                />
              </span>
            </button>
            {isOpen && (
              <div className="border-t border-border px-3 py-2.5">
                <TogglePicker
                  options={g.options}
                  value={value}
                  onChange={onChange}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Надёжность подрядчика. Цифры и саму оценку считает бэкенд — здесь только показ.
 *
 * Когда истории мало, оценка приходит пустой (null), и полосы нет вовсе:
 * пустая шкала читалась бы как «ноль». По той же причине рядом со шкалой всегда
 * стоит, на скольких приглашениях она построена: 100 из 100 по двум
 * приглашениям — не проверенная репутация, и выглядеть ею не должно.
 */
function ReliabilityCard({ card }: { card: SupplierScorecard }) {
  const stats: {
    label: string;
    value: string;
    danger?: boolean;
    icon?: React.ReactNode;
  }[] = [
    { label: 'Приглашений', value: String(card.invites) },
    { label: 'Ответов', value: String(card.replies) },
    { label: 'Перевозок', value: String(card.wins) },
  ];
  if (card.breaks > 0)
    stats.push({
      label: 'Срывов после выбора',
      value: String(card.breaks),
      danger: true,
    });
  if (card.responseRate != null)
    stats.push({
      label: 'Отвечает',
      value: `${Math.round(card.responseRate)}%`,
    });
  if (card.avgResponseMin != null)
    stats.push({
      label: 'Среднее время ответа',
      icon: <Clock size={10} />,
      value:
        card.avgResponseMin < 60
          ? `~${card.avgResponseMin} мин`
          : `~${Math.round(card.avgResponseMin / 60)} ч`,
    });

  return (
    <Section
      title="Надёжность"
      icon={<ShieldCheck size={14} className="text-primary" />}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          {card.reliability != null ? (
            <span
              className={cn(
                'rounded-lg border px-2.5 py-1 text-sm font-semibold',
                reliabilityCls(card.reliability),
              )}
            >
              {card.reliability} / 100
            </span>
          ) : (
            <span className="rounded-lg border border-border bg-muted px-2.5 py-1 text-sm font-medium text-muted-foreground">
              оценки пока нет
            </span>
          )}
          <div className="min-w-[12rem] flex-1">
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              {card.reliability != null && (
                <div
                  className={cn(
                    'h-full rounded-full transition-all',
                    reliabilityBarCls(card.reliability),
                  )}
                  style={{
                    width: `${Math.min(100, Math.max(0, card.reliability))}%`,
                  }}
                />
              )}
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {card.invites > 0
                ? `по ${card.invites} ${card.invites % 10 === 1 && card.invites % 100 !== 11 ? 'приглашению' : 'приглашениям'}`
                : 'приглашений ещё не было'}
            </p>
          </div>
        </div>

        <p className="text-xs text-muted-foreground">{card.note}</p>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          {stats.map((s) => (
            <div
              key={s.label}
              className="rounded-lg border border-border bg-background px-2.5 py-2"
            >
              <div
                className={cn(
                  'text-base font-semibold',
                  s.danger && 'text-red-600',
                )}
              >
                {s.value}
              </div>
              <div className="flex items-center gap-1 text-[11px] leading-tight text-muted-foreground">
                {s.icon}
                {s.label}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Section>
  );
}

function BindPanel({
  supplier,
  accounts,
  countries,
  onClose,
  onSaved,
  onDeleted,
}: {
  supplier: SupplierRow;
  accounts: TelegramAccountRow[];
  countries: string[];
  onClose: () => void;
  onSaved: (s: Partial<SupplierRow> & { id: string }) => void;
  onDeleted: (id: string) => void;
}) {
  const [username, setUsername] = useState(supplier.telegramUsername ?? '');
  /**
   * Контакты. Для карточек, заведённых до их появления, разбираем старое поле
   * почты по «;» — иначе логист увидел бы пустой список там, где адреса есть.
   */
  const [contacts, setContacts] = useState<ContactDraft[]>(
    supplier.contacts?.length
      ? supplier.contacts.map((c) => ({
          channel: c.channel,
          address: c.address,
          name: c.name,
        }))
      : (supplier.email ?? '')
          .split(/[;,]/)
          .map((e) => e.trim())
          .filter((e) => e.includes('@'))
          .map((address) => ({ channel: 'email', address, name: '' })),
  );
  const [phone, setPhone] = useState(supplier.phone ?? '');
  const [channel, setChannel] = useState<ContactChannel>(
    supplier.contactChannel ?? 'telegram',
  );
  const [language, setLanguage] = useState<ContactLanguage>(
    supplier.preferredLanguage ?? 'RU',
  );
  const [directions, setDirections] = useState<string[]>(
    supplier.directions ?? [],
  );
  // Тот же приём, что и при заведении: набранное, но не добавленное доводим
  // сами, иначе маршрут пропадает молча.
  const routes = useRef<RouteEditorHandle>(null);
  // Страна подрядчика. В правке её не было вовсе — только показ, — и
  // исправить заведённую без страны карточку было нечем (37 из 82).
  const [country, setCountry] = useState(supplier.country ?? '');
  const [modes, setModes] = useState<string[]>(supplier.transportModes ?? []);
  const [vehicleTypes, setVehicleTypes] = useState<string[]>(
    supplier.vehicleTypes ?? [],
  );
  const [accountId, setAccountId] = useState(supplier.telegramAccountId ?? '');
  const offices = useOffices();
  const [officeIds, setOfficeIds] = useState<string[]>(
    (supplier.offices ?? []).map((o) => o.id),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Удаление необратимо, поэтому подтверждается вторым нажатием: отдельная
  // модалка ради одной кнопки избыточна, но снести подрядчика одним кликом нельзя.
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** Скрытие обратимо, поэтому без подтверждения — в отличие от удаления. */
  const [archiving, setArchiving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  /** Похожие подрядчики, найденные сервером — ждут подтверждения логиста. */
  const [duplicates, setDuplicates] = useState<DuplicateSupplierMatch[] | null>(
    null,
  );

  const remove = async () => {
    setDeleting(true);
    setError(null);
    try {
      await tenderApi.suppliers.remove(supplier.id);
      onDeleted(supplier.id);
    } catch (e) {
      setError((e as Error).message);
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const save = async (force = false) => {
    setSaving(true);
    setError(null);
    try {
      const dirs = routes.current?.flush() ?? directions;
      const res = await tenderApi.suppliers.update(supplier.id, {
        telegramUsername: username.trim() || undefined,
        contacts,
        phone,
        country: country.trim(),
        contactChannel: channel,
        preferredLanguage: language,
        directions: dirs,
        transportModes: modes,
        vehicleTypes,
        officeIds,
        telegramAccountId: accountId || undefined,
        force,
      });
      if (res.status === 'duplicates') {
        setDuplicates(res.duplicates);
        setSaving(false);
        return;
      }
      onSaved({
        id: supplier.id,
        telegramUsername: username.trim().replace('@', '') || null,
        email:
          contacts
            .filter((c) => (c.channel ?? 'email') === 'email')
            .map((c) => c.address)
            .join(' ; ') || null,
        contacts: contacts.map((c, i) => ({
          id: String(i),
          channel: c.channel ?? 'email',
          address: c.address,
          name: c.name ?? null,
        })),
        phone: phone.trim() || null,
        country: country.trim() || null,
        contactChannel: channel,
        preferredLanguage: language,
        directions: dirs,
        transportModes: modes,
        vehicleTypes,
        offices: offices.filter((o) => officeIds.includes(o.id)),
        telegramAccountId: accountId || null,
      });
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  /** Подпись свёрнутого выбора аккаунта — чтобы не разворачивать ради проверки. */
  const accountLabel =
    accounts.find((a) => a.id === accountId)?.label ?? 'авто-выбор';

  return (
    <CenteredModal
      title={supplier.name}
      width="max-w-[1140px]"
      onClose={onClose}
      badge={
        <div className="flex shrink-0 items-center gap-1.5">
          {country.trim() && (
            <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/60 px-1.5 py-0.5 text-[11px] text-muted-foreground">
              <Globe size={10} /> {country.trim()}
            </span>
          )}
          {supplier.archived ? (
            <span className="rounded-md border border-border bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
              скрыт из работы
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-md border border-green-200 bg-green-50 px-1.5 py-0.5 text-[11px] font-medium text-green-700">
              <span className="h-1.5 w-1.5 rounded-full bg-green-600" /> в
              работе
            </span>
          )}
        </div>
      }
      footer={
        <div className="space-y-2">
          {error && <div className="text-xs text-red-600">{error}</div>}
          {duplicates ? (
            <DuplicateWarning
              duplicates={duplicates}
              busy={saving}
              onConfirm={() => save(true)}
              onCancel={() => setDuplicates(null)}
            />
          ) : (
            <div className="flex items-center justify-between gap-3">
              <p className="hidden text-xs text-muted-foreground sm:block">
                Правки вступают в силу только после сохранения.
              </p>
              <button
                onClick={() => save(false)}
                disabled={saving}
                className="flex items-center justify-center gap-2 rounded-lg bg-primary px-5 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40 max-sm:w-full"
              >
                {saving ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <Check size={15} />
                )}{' '}
                Сохранить изменения
              </button>
            </div>
          )}
        </div>
      }
    >
      {/*
        Разделы идут в том порядке, в каком карточку читают: сперва как писать,
        потом стоит ли звать, потом что и куда возит. Шапка и «Сохранить
        изменения» закреплены, прокручивается только середина.
      */}
      <div className="space-y-6">
        <Section
          title="Связь с подрядчиком"
          icon={<Send size={14} className="text-primary" />}
        >
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label>Канал связи</Label>
                <ChannelSelect value={channel} onChange={setChannel} />
                <p className="text-xs text-muted-foreground">
                  Куда уходят запросы: в Telegram, на почту или сразу оба.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label>Язык общения</Label>
                <LangSelect value={language} onChange={setLanguage} />
                <p className="text-xs text-muted-foreground">
                  Запросы и уведомления уходят на этом языке.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Telegram @username</Label>
                  <Input
                    className="h-10"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="@contractor"
                  />
                  <p className="text-xs text-muted-foreground">
                    Нужно для первого контакта. Дальше система запомнит
                    подрядчика по его ID.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label>Телефон</Label>
                  <Input
                    className="h-10"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+998 90 123-45-67"
                  />
                  <p className="text-xs text-muted-foreground">
                    По номеру Telegram находит подрядчика и отдаёт @username —
                    без него нельзя написать тому, у кого есть только числовой
                    ID.
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <ContactsEditor value={contacts} onChange={setContacts} />

              {/*
                Аккаунт рассылки — наша внутренняя кухня, а не свойство
                подрядчика: в свёрнутом виде он не отвлекает, но подпись
                показывает выбранное, чтобы разворачивать ради проверки.
              */}
              <details className="rounded-lg border border-border bg-muted/30 px-3 py-2">
                <summary className="cursor-pointer select-none text-xs text-muted-foreground">
                  Аккаунт рассылки Telegram — {accountLabel}
                </summary>
                <div className="space-y-1.5 pt-2.5">
                  <select
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    className="h-10 w-full rounded-lg border border-border bg-background px-2 text-sm outline-none"
                  >
                    <option value="">Авто-выбор</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label} ({a.phone})
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground">
                    С какого нашего аккаунта писать. Авто-выбор распределяет
                    подрядчиков между аккаунтами сам.
                  </p>
                </div>
              </details>
            </div>
          </div>
        </Section>

        {supplier.scorecard && <ReliabilityCard card={supplier.scorecard} />}

        <Section
          title="География и маршруты"
          icon={<Globe size={14} className="text-primary" />}
        >
          <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
            <div className="space-y-1.5">
              <Label>Страна подрядчика</Label>
              <Input
                className="h-10"
                list="countries-datalist"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="Казахстан"
              />
              <p className="text-xs text-muted-foreground">
                Где сидит сам подрядчик. На подбор по маршрутам не влияет.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label>Маршруты</Label>
              <RouteEditor
                ref={routes}
                value={directions}
                onChange={setDirections}
                countries={countries}
              />
              <p className="text-xs text-muted-foreground">
                Страна отправления → страна назначения. Направление учитывается:
                если возит и обратно — отметьте «и обратно». Записи старого
                формата помечены и сами не удаляются — замените их парой стран.
              </p>
            </div>
          </div>
        </Section>

        <div className="grid gap-6 lg:grid-cols-2">
          <Section
            title="Что возит"
            icon={<Truck size={14} className="text-primary" />}
          >
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label>Типы перевозки</Label>
                <TogglePicker
                  options={MODES}
                  value={modes}
                  onChange={setModes}
                />
                <p className="text-xs text-muted-foreground">
                  Авто, ж/д, авиа, море — можно отметить несколько.
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label>Виды транспорта</Label>
                  <span className="text-xs text-muted-foreground">
                    {vehicleTypes.length > 0
                      ? `Выбрано: ${vehicleTypes.length}`
                      : 'Не выбрано'}
                  </span>
                </div>
                <VehicleAccordion
                  groups={VEHICLE_GROUP_OPTIONS}
                  value={vehicleTypes}
                  onChange={setVehicleTypes}
                />
                <p className="text-xs text-muted-foreground">
                  По ним запрос отбирает подрядчиков под нужный транспорт. Пусто
                  — подрядчик остаётся в списке, просто не отфильтруется.
                </p>
              </div>
            </div>
          </Section>

          <Section
            title="Офисы"
            icon={<Building2 size={14} className="text-primary" />}
            hint="Метка и фильтр: подрядчик остаётся виден всем, но его можно отобрать по офису."
          >
            <OfficePicker
              offices={offices}
              value={officeIds}
              onChange={setOfficeIds}
            />
          </Section>
        </div>

        {/* Опасная зона: убрать из работы и стереть насовсем. */}
        <section className="rounded-xl border border-red-200 bg-red-50/40 p-4 sm:p-5">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-red-700">
            <AlertTriangle size={14} /> Управление статусом
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Скрытие обратимо, удаление — нет.
          </p>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {/*
              Скрыть из работы — обратимое действие, поэтому без подтверждения:
              подрядчик пропадает из подбора и перестаёт получать сообщения, но
              переписка, приглашения и ставки остаются на месте.
            */}
            <div className="rounded-lg border border-border bg-card p-3">
              <button
                type="button"
                disabled={archiving}
                onClick={async () => {
                  setArchiving(true);
                  try {
                    const next = !supplier.archived;
                    await tenderApi.suppliers.setArchived(supplier.id, next);
                    onSaved({ id: supplier.id, archived: next });
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setArchiving(false);
                  }
                }}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-border px-3 py-2 text-sm transition-colors hover:bg-muted disabled:opacity-40"
              >
                {archiving ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <EyeOff size={14} />
                )}
                {supplier.archived ? 'Вернуть в работу' : 'Скрыть из работы'}
              </button>
              <p className="mt-2 text-xs text-muted-foreground">
                {supplier.archived
                  ? 'Сейчас скрыт: не виден в подборе и не получает сообщений.'
                  : 'Пропадёт из подбора и перестанет получать сообщения. Переписка и ставки останутся.'}
              </p>
            </div>

            <div className="rounded-lg border border-red-200 bg-card p-3">
              {confirmDelete ? (
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground">
                    Удалить «{supplier.name}» безвозвратно? Вместе с ним
                    пропадут его ставки и ответы в прошлых запросах — и его
                    вклад в статистику цен по маршрутам.
                  </p>
                  <div className="flex gap-2">
                    <button
                      onClick={remove}
                      disabled={deleting}
                      className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-red-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700 disabled:opacity-40"
                    >
                      {deleting ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <Trash2 size={14} />
                      )}{' '}
                      Удалить
                    </button>
                    <button
                      onClick={() => setConfirmDelete(false)}
                      disabled={deleting}
                      className="rounded-lg border border-border px-3 py-2 text-sm transition-colors hover:bg-muted"
                    >
                      Отмена
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    onClick={() => setConfirmDelete(true)}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-red-200 px-3 py-2 text-sm text-red-600 transition-colors hover:bg-red-50"
                  >
                    <Trash2 size={14} /> Удалить подрядчика
                  </button>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Спросим подтверждение: вместе с карточкой пропадут ставки и
                    ответы подрядчика.
                  </p>
                </>
              )}
            </div>
          </div>
        </section>
      </div>
    </CenteredModal>
  );
}
