import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { useState, useEffect, useCallback, Fragment } from 'react';
import {
  ArrowLeft,
  Trophy,
  CheckCircle2,
  Send,
  Loader2,
  MapPin,
  Calendar,
  MessageSquare,
  X,
  AlertTriangle,
  Clock,
  Sparkles,
  ChevronDown,
  ChevronRight,
  TrendingDown,
  BarChart3,
  Paperclip,
  Trash2,
  Search,
  ShieldCheck,
  Scale,
  Truck,
  FileText,
  Mail,
} from 'lucide-react';
import {
  tenderApi,
  notificationApi,
  TenderDetail,
  TenderStatus,
  DeliveryStatus,
  TenderReplyRow,
  TENDER_MODE_LABELS,
  PRICE_BASIS_LABELS,
  AwardStatus,
  AWARD_STATUS_LABELS,
  DECLINE_REASON_LABELS,
  RouteBenchmark,
  TenderBidRow,
  SupplierRow,
} from '../lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { subscribeToTender, getSocket } from '@/lib/socket';
import SupplierChat from '@/components/SupplierChat';
import { confirmOnStand } from '../lib/env';
import { getUser } from '../lib/auth';

const STATUS: Record<TenderStatus, { label: string; cls: string }> = {
  draft: {
    label: 'Черновик',
    cls: 'bg-slate-100 text-slate-600 border-slate-200',
  },
  sent: { label: 'Отправлен', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  collecting: {
    label: 'Сбор ставок',
    cls: 'bg-amber-50 text-amber-700 border-amber-200',
  },
  award_pending: {
    label: 'Ждём подтверждения',
    cls: 'bg-violet-50 text-violet-700 border-violet-200',
  },
  decided: {
    label: 'Выбран',
    cls: 'bg-green-50 text-green-700 border-green-200',
  },
  closed: {
    label: 'Закрыт',
    cls: 'bg-slate-100 text-slate-600 border-slate-200',
  },
  cancelled: { label: 'Отменён', cls: 'bg-red-50 text-red-700 border-red-200' },
};

const AWARD_BADGE: Record<AwardStatus, string> = {
  pending: 'bg-violet-50 text-violet-700 border-violet-200',
  confirmed: 'bg-green-50 text-green-700 border-green-200',
  refused: 'bg-red-50 text-red-700 border-red-200',
  expired: 'bg-slate-100 text-slate-600 border-slate-200',
};

const DELIVERY: Record<DeliveryStatus, { label: string; cls: string }> = {
  pending: { label: 'Ожидает', cls: 'text-slate-500' },
  sent: { label: 'Отправлено', cls: 'text-blue-600' },
  error: { label: 'Ошибка', cls: 'text-red-600' },
};

function error_msg(raw: string) {
  const str = raw.toLowerCase();
  // Часть причин бэкенд формулирует сам и уже по-русски («нет Telegram у
  // подрядчика», «нет email у подрядчика»). Такие показываем как есть: они
  // конкретнее любого нашего обобщения.
  if (!/[a-z]/.test(str)) return raw;
  if (
    str.includes('could not find the input entity') ||
    str.includes('peer_id_invalid')
  )
    return 'Не указан @username или номер телефона (или нужен начатый диалог)';
  if (str.includes('username_not_occupied') || str.includes('no user has'))
    return 'Username не существует';
  if (str.includes('user_privacy_restricted'))
    return 'Настройки приватности запрещают сообщения';
  if (str.includes('blocked') || str.includes("can't write"))
    return 'Подрядчик заблокировал аккаунт';
  if (str.includes('flood_wait') || str.includes('too many requests'))
    return 'Лимит Telegram — попробуйте позже';
  if (str.includes('auth_key') || str.includes('unauthorized'))
    return 'Telegram-аккаунт не авторизован';
  return 'Не удалось отправить';
}

const CHANNEL_LABEL: Record<string, string> = {
  telegram: 'TG',
  email: 'Почта',
  both: 'TG+Почта',
};

function money(amount: string | number | null, currency: string | null) {
  if (amount == null) return '—';
  return `${Number(amount).toLocaleString('ru-RU')} ${currency ?? ''}`.trim();
}

/**
 * Курсы к USD — те же значения, что на бэке (FX_RATES_USD). Нужны только чтобы
 * показать порядок величины в валюте тендера, счета по ним не выставляют.
 */
const RATES_TO_USD: Record<string, number> = {
  USD: 1,
  EUR: 1.08,
  RUB: 0.011,
  UZS: 0.000079,
  KZT: 0.0019,
  CNY: 0.14,
};

/** Цена в валюте тендера. null = курс неизвестен → сравнивать напрямую нельзя. */
function comparable(
  amount: string | null,
  from: string | null,
  to: string | null,
): number | null {
  if (amount == null || !from || !to) return null;
  if (from === to) return Number(amount);
  const a = RATES_TO_USD[from];
  const b = RATES_TO_USD[to];
  if (!a || !b) return null;
  return (Number(amount) * a) / b;
}

/**
 * Цены, которые подрядчик присылал по этому тендеру, в порядке поступления.
 * Подряд идущие одинаковые суммы схлопываем: подрядчик мог прислать несколько
 * сообщений, не меняя цену, и «11000 → 11000 → 2500» читалось бы как торг.
 */
function priceTrail(
  bids: TenderBidRow[],
  supplierId: string,
): Array<{ amount: number; currency: string | null }> {
  const out: Array<{ amount: number; currency: string | null }> = [];
  for (const b of bids) {
    if (b.supplierId !== supplierId || b.amount == null) continue;
    const amount = Number(b.amount);
    if (!Number.isFinite(amount)) continue;
    if (out.length > 0 && out[out.length - 1].amount === amount) continue;
    out.push({ amount, currency: b.currency });
  }
  return out;
}

/** Ставка неоднозначна: подрядчик назвал несколько цен при разных условиях. */
function isAmbiguous(r: TenderReplyRow): boolean {
  return (r.priceOptions?.length ?? 0) > 1;
}

/**
 * Медиана по ВСЕМ маршрутам ориентиром быть не может (в одной выборке и 200, и
 * 21000), поэтому глобальный уровень показываем как «нет истории», а не цифрой.
 */
function benchmarkUsable(b: RouteBenchmark | null): b is RouteBenchmark {
  return !!b && b.level !== 'global' && b.medianPurchase != null;
}

/** Отклонение от ориентира в процентах; null — сравнивать не с чем. */
function deviationPct(
  r: TenderReplyRow,
  tenderCurrency: string | null,
  b: RouteBenchmark | null,
): number | null {
  if (!benchmarkUsable(b) || r.amount == null) return null;
  const price = comparable(r.amount, r.currency, b.currency ?? tenderCurrency);
  if (price == null || !b.medianPurchase) return null;
  return ((price - b.medianPurchase) / b.medianPurchase) * 100;
}

/** Плитка сводки рассылки. */
function StatTile({
  label,
  value,
  tone,
  icon,
}: {
  label: string;
  value: string | number;
  tone?: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border bg-card px-3 py-2">
      <div className={cn('text-lg font-semibold leading-tight', tone)}>
        {value}
      </div>
      <div className="flex items-center gap-1 text-[11px] leading-tight text-muted-foreground">
        {icon}
        {label}
      </div>
    </div>
  );
}

/** Строка «подпись — значение» в подробных параметрах запроса. */
function ParamRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex gap-2 text-xs">
      <span className="w-40 shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words">{value}</span>
    </div>
  );
}

/**
 * Исходное сообщение подрядчика отдельным окном.
 *
 * Раньше текст раскрывался строкой внутри таблицы и ломал её ширину на длинных
 * письмах. Текст подрядчика — источник истины по ставке, поэтому показывается
 * как пришёл, без разбора ИИ.
 */
function RawMessageModal({
  reply,
  channel,
  onClose,
}: {
  reply: TenderReplyRow;
  channel?: string;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b bg-card px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold">
              {reply.supplier.name}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Как написал подрядчик ·{' '}
              {new Date(reply.receivedAt).toLocaleString('ru-RU', {
                timeZone: 'Asia/Tashkent',
              })}
              {channel ? ` · ${CHANNEL_LABEL[channel] ?? channel}` : ''}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Закрыть"
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X size={16} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          <pre className="whitespace-pre-wrap break-words rounded-lg border border-border bg-card p-3 text-xs">
            {reply.rawText}
          </pre>
        </div>
      </div>
    </div>
  );
}

/**
 * Кнопка переписки со значком непрочитанного. Значок висит именно на ней, а не
 * отдельной колонкой: логист и так щёлкает сюда, чтобы прочитать, — и после
 * открытия чата значок гаснет сам.
 */
function ChatButton({
  unread,
  onClick,
  className,
}: {
  unread: number;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      onClick={onClick}
      title={
        unread > 0 ? `Новых сообщений: ${unread}` : 'Переписка с подрядчиком'
      }
      className={cn(
        'relative text-muted-foreground hover:text-foreground transition-colors',
        unread > 0 && 'text-blue-600',
        className,
      )}
    >
      <MessageSquare size={14} />
      {unread > 0 && (
        <span className="absolute -top-1.5 -right-1.5 min-w-[14px] h-3.5 px-1 rounded-full bg-red-500 text-white text-[9px] font-medium flex items-center justify-center">
          {unread > 9 ? '9+' : unread}
        </span>
      )}
    </button>
  );
}

export default function RateRequestDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();

  const [tender, setTender] = useState<TenderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [closing, setClosing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selectingId, setSelectingId] = useState<string | null>(null);
  /** Ответ, чьё исходное сообщение открыто отдельным окном. */
  const [openRawId, setOpenRawId] = useState<string | null>(null);
  /** Ответ, у которого раскрыты подробности предложения. */
  const [openDetailsId, setOpenDetailsId] = useState<string | null>(null);
  /** Подробные параметры запроса свёрнуты: открывают карточку ради ставок. */
  const [paramsOpen, setParamsOpen] = useState(false);
  /** Панель инструментов таблицы ответов. */
  const [replySearch, setReplySearch] = useState('');
  const [currencyFilter, setCurrencyFilter] = useState('');
  const [transitFilter, setTransitFilter] = useState('all');
  const [replyStatusFilter, setReplyStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState('rank');
  const [onlyPriced, setOnlyPriced] = useState(false);
  const [onlyCompared, setOnlyCompared] = useState(false);
  /**
   * Отмеченные для сравнения. Это только просмотр и к выбору победителя
   * отношения не имеет: победителя назначает кнопка «Выбрать» через бэкенд,
   * и он всегда один.
   */
  const [compareIds, setCompareIds] = useState<Set<string>>(new Set());
  const [improving, setImproving] = useState(false);
  const [benchmark, setBenchmark] = useState<RouteBenchmark | null>(null);
  /** Подрядчик, с которым открыт чат. */
  const [chatWith, setChatWith] = useState<{ id: string; name: string } | null>(
    null,
  );
  /**
   * Список приглашённых свёрнут по умолчанию: на запросе в полсотни подрядчиков
   * он отодвигал таблицу ответов на две тысячи пикселей вниз, а открывают
   * карточку ради неё.
   */
  const [invitesOpen, setInvitesOpen] = useState(false);
  /** Непрочитанное по подрядчикам: supplierId → сколько. Считает сервер. */
  const [unread, setUnread] = useState<Record<string, number>>({});
  /** Из уведомления пришли «в переписку с подрядчиком» — открываем её сразу. */
  const requestedChatId = (location.state as { openChatWith?: string } | null)
    ?.openChatWith;
  /**
   * Запрос создан, но часть файлов не приложилась. Сам запрос при этом целый,
   * поэтому мастер не стал его отменять и передал список сюда — здесь файл
   * можно приложить заново, не создавая второй такой же запрос.
   */
  const attachmentsFailed = (
    location.state as { attachmentsFailed?: string[] } | null
  )?.attachmentsFailed;

  /**
   * Справочник подрядчиков — только ради страны и надёжности: в ответе тендера
   * их нет, а решение принимают и по ним. Грузится молча и необязательно:
   * таблица полностью работает и без него, просто без этих двух полей.
   */
  const [directory, setDirectory] = useState<Record<string, SupplierRow>>({});
  useEffect(() => {
    tenderApi.suppliers
      .list()
      .then((rows) =>
        setDirectory(Object.fromEntries(rows.map((r) => [r.id, r]))),
      )
      .catch(() => undefined);
  }, []);

  const load = useCallback(() => {
    if (!id) return;
    tenderApi.tenders
      .get(id)
      .then(setTender)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(load, [load]);

  /**
   * Фоновое обновление: только данные. Ошибку глушим и спиннер не трогаем —
   * моргнувшая сеть не должна подменять таблицу со ставками текстом ошибки,
   * а мигающий спиннер раз в цикл раздражал бы больше, чем помогал.
   */
  /**
   * Непрочитанное — отдельным запросом, а не полем карточки: ответ `getTender`
   * кладётся в состояние целиком после отправки и выбора победителя, и
   * персональный счёт затирался бы этими ответами.
   */
  const refreshUnread = useCallback(() => {
    if (!id) return;
    notificationApi
      .unreadBySupplier(id)
      .then(setUnread)
      .catch(() => undefined);
  }, [id]);

  useEffect(refreshUnread, [refreshUnread]);

  const refresh = useCallback(() => {
    if (!id) return;
    tenderApi.tenders
      .get(id)
      .then(setTender)
      .catch(() => undefined);
    refreshUnread();
  }, [id, refreshUnread]);

  // Живые ставки: сервер сам сообщает, что по запросу что-то изменилось.
  // Перечитываем карточку целиком — ранги считает бэкенд, и собирать их на
  // клиенте по кусочкам значит рано или поздно разойтись с истиной.
  useEffect(() => {
    if (!id) return;
    return subscribeToTender(id, refresh);
  }, [id, refresh]);

  /**
   * Запасной путь. Сокет может не подняться — сетевая политика офиса, упавший
   * шлюз, отсутствующий VITE_WS_URL. Логист не должен из-за этого остаться
   * перед застывшей страницей, поэтому при отсутствии связи включаем опрос.
   */
  useEffect(() => {
    if (!id) return;
    const socket = getSocket();
    let timer: ReturnType<typeof setInterval> | null = null;

    const startPolling = () => {
      if (!timer) timer = setInterval(refresh, 20_000);
    };
    const stopPolling = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };

    if (!socket) startPolling();
    else {
      if (!socket.connected) startPolling();
      socket.on('connect', stopPolling);
      socket.on('disconnect', startPolling);
      socket.on('connect_error', startPolling);
    }

    return () => {
      stopPolling();
      socket?.off('connect', stopPolling);
      socket?.off('disconnect', startPolling);
      socket?.off('connect_error', startPolling);
    };
  }, [id, refresh]);

  // Рыночный ориентир по маршруту — грузим отдельно, чтобы пустая история
  // аналитики не мешала показать сам тендер.
  useEffect(() => {
    if (!tender) return;
    tenderApi.tenders
      .benchmark({
        origin: tender.origin,
        destination: tender.destination,
        originCountry: tender.originCountry,
        destinationCountry: tender.destinationCountry,
        currency: tender.currency,
      })
      .then(setBenchmark)
      .catch(() => setBenchmark(null));
  }, [tender?.id, tender?.origin, tender?.destination]);

  useEffect(() => {
    if (!requestedChatId || !tender) return;
    const name =
      tender.invites.find((i) => i.supplier.id === requestedChatId)?.supplier
        .name ??
      tender.replies.find((r) => r.supplierId === requestedChatId)?.supplier
        .name;
    if (!name) return;
    setChatWith({ id: requestedChatId, name });
    // Просьбу из уведомления гасим сразу после открытия. Иначе закрытие чата
    // возвращало бы нас в этот же эффект — и он открывал бы переписку снова,
    // не давая её закрыть. Заодно перезагрузка страницы больше её не воскрешает.
    navigate('.', { replace: true, state: null });
  }, [requestedChatId, tender, navigate]);

  /**
   * Закрыть запрос.
   *
   * Спрашиваем ВСЕГДА, как и у кнопки удаления: confirmOnStand молчит на боевой
   * сборке, а с 21.12.2026 закрытие московским офисом раскрывает подрядчикам
   * лучший полученный тариф — отозвать такое письмо нечем. Офис фронту
   * неизвестен (в ответе входа его нет), поэтому вопрос честно описывает оба
   * случая, а решает бэкенд по токену.
   */
  const closeTender = async () => {
    if (!id || !tender) return;
    const bidders = tender.replies.filter((r) => r.amount != null).length;
    if (
      !window.confirm(
        `Закрыть запрос ${tender.origin} → ${tender.destination}?\n\n` +
          'Напоминания подрядчикам по нему больше не уйдут.\n' +
          (bidders
            ? `Подрядчикам, давшим ставку (${bidders}), уйдёт письмо о закрытии; ` +
              'у московского офиса в нём будет указан лучший полученный тариф.'
            : 'Ставок нет — писем никому не уйдёт.'),
      )
    )
      return;
    setClosing(true);
    setError(null);
    try {
      setTender(await tenderApi.tenders.close(id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setClosing(false);
    }
  };

  /**
   * Стереть запрос насовсем. Только у админа (решение заказчика 27.11.2026).
   *
   * Спрашиваем ВСЕГДА, в том числе на проде: confirmOnStand тут не годится —
   * он молчит на боевой сборке, а это единственное действие в карточке, которое
   * нечем отменить. В вопросе перечисляем, что именно уйдёт, иначе «Удалить»
   * читается как «убрать из списка».
   */
  const removeTender = async () => {
    if (!id || !tender) return;
    const counts = [
      tender.invites.length ? `приглашений: ${tender.invites.length}` : null,
      tender.replies.length ? `ответов: ${tender.replies.length}` : null,
      tender.attachments?.length
        ? `файлов: ${tender.attachments.length}`
        : null,
    ].filter(Boolean);
    if (
      !window.confirm(
        `Стереть запрос ${tender.origin} → ${tender.destination} насовсем?\n\n` +
          `Уйдёт безвозвратно${counts.length ? ` — ${counts.join(', ')}` : ''}.\n` +
          'Переписка с подрядчиками останется в их чатах.\n\n' +
          'Восстановить будет нечем.',
      )
    )
      return;
    setDeleting(true);
    setError(null);
    try {
      await tenderApi.tenders.remove(id);
      navigate('/rate-requests', { replace: true });
    } catch (e) {
      setError((e as Error).message);
      setDeleting(false);
    }
  };

  /** Приложить файлы к запросу. Каждый уходит независимо — один сбой не рвёт остальные. */
  const addAttachments = async (picked: File[]) => {
    if (!id || !picked.length) return;
    setUploading(true);
    setError(null);
    const failed: string[] = [];
    for (const f of picked) {
      try {
        await tenderApi.tenders.addAttachment(id, f);
      } catch (e) {
        failed.push(`${f.name} (${(e as Error).message})`);
      }
    }
    if (failed.length) setError(`Не приложились: ${failed.join('; ')}`);
    // load() намеренно не ждём: он объявлен без возврата промиса, потому что
    // подаётся в useEffect, а эффект не вправе возвращать ничего, кроме уборки.
    load();
    setUploading(false);
  };

  const removeAttachment = async (attachmentId: string) => {
    if (!id) return;
    setError(null);
    try {
      await tenderApi.tenders.removeAttachment(id, attachmentId);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const send = async () => {
    if (!id) return;
    // Счётчик считаем здесь, а не берём pendingCount ниже: тот объявлен после
    // раннего выхода по !tender и в этом замыкании существовать не обязан.
    const pending =
      tender?.invites.filter((i) => i.deliveryStatus !== 'sent').length ?? 0;
    if (
      !confirmOnStand(
        `Приглашения уйдут реальным подрядчикам в Telegram (${pending}).`,
      )
    )
      return;
    setSending(true);
    setError(null);
    try {
      // Ответ приходит сразу: рассылка идёт в фоне, а её ход показывает счётчик
      // ниже — он обновляется событиями из сокета. Ждать здесь нельзя, прокси
      // Netlify рвёт соединение на 26-й секунде.
      setTender(await tenderApi.tenders.send(id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  const select = async (supplierId: string) => {
    if (!id) return;
    if (!confirmOnStand('Выбранному подрядчику уйдёт запрос подтверждения.'))
      return;
    setSelectingId(supplierId);
    setError(null);
    try {
      setTender(await tenderApi.tenders.select(id, supplierId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSelectingId(null);
    }
  };

  const requestImprovement = async () => {
    if (!id) return;
    if (
      !confirmOnStand(
        'Подрядчикам дороже лидера уйдёт предложение улучшить ставку.',
      )
    )
      return;
    setImproving(true);
    setError(null);
    try {
      setTender(await tenderApi.tenders.requestImprovement(id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setImproving(false);
    }
  };

  if (loading) {
    return (
      <div className="py-16 text-center text-sm text-muted-foreground">
        <Loader2 className="animate-spin mx-auto mb-2" /> Загрузка…
      </div>
    );
  }
  if (!tender) {
    return (
      <div className="py-16 text-center text-sm text-muted-foreground">
        Тендер не найден
      </div>
    );
  }

  const st = STATUS[tender.status];
  const pendingCount = tender.invites.filter(
    (i) => i.deliveryStatus !== 'sent',
  ).length;
  const isClosed = tender.status === 'closed' || tender.closedAt != null;
  const canSend =
    tender.status !== 'decided' &&
    tender.status !== 'cancelled' &&
    !isClosed &&
    pendingCount > 0;
  const sentCount = tender.invites.length - pendingCount;
  // Приглашение с ошибкой уже отработано — если считать его «в очереди»,
  // счётчик прогресса застынет и будет крутиться вечно.
  const queuedCount = tender.invites.filter(
    (i) => i.deliveryStatus !== 'sent' && i.deliveryStatus !== 'error',
  ).length;
  const errorCount = tender.invites.filter(
    (i) => i.deliveryStatus === 'error',
  ).length;
  // Считаем по всем подрядчикам запроса, а не только по строкам в таблице
  // ответов: подрядчик мог написать что-то, что не разобралось в ставку, — и
  // тогда в свёрнутом виде его сообщение не видно больше нигде.
  const unreadTotal = Object.values(unread).reduce((a, b) => a + b, 0);
  // Рассылка идёт в фоне: пока не все разосланы, показываем прогресс, который
  // растёт сам по событиям из сокета.
  const sendingInBackground = queuedCount > 0 && sentCount > 0;
  const decided = tender.status === 'decided';
  /**
   * Файлы правятся только до рассылки. После неё часть подрядчиков уже получила
   * один комплект, и правка развела бы запрос в двух версиях — незаметно для
   * логиста. Отдельному подрядчику файл можно дослать из чата с ним.
   */
  const isSent = tender.status !== 'draft';
  const awardPending = tender.status === 'award_pending';
  // Торг возможен один раз и только пока есть с чем работать.
  const pricedCount = tender.replies.filter(
    (r) => r.accepted !== false && r.amount != null,
  ).length;
  const canImprove =
    !decided &&
    !awardPending &&
    tender.status !== 'cancelled' &&
    !tender.improvementRequestedAt &&
    pricedCount > 1;
  // Replies ordered by rank (nulls last). Ранг считает бэкенд — это и есть
  // порядок по умолчанию, сортировки панели лишь переставляют уже готовый
  // список и ничего в ранжировании не меняют.
  const replies = [...tender.replies].sort(
    (a, b) => (a.rank ?? 99) - (b.rank ?? 99),
  );

  /** Сколько приглашённых ответили — по подрядчикам, а не по строкам таблицы. */
  const repliedCount = tender.invites.filter((i) =>
    tender.replies.some((r) => r.supplierId === i.supplierId),
  ).length;
  const awaitingCount = Math.max(0, sentCount - repliedCount);
  const replyRate =
    sentCount > 0 ? Math.round((repliedCount / sentCount) * 100) : null;
  /** Канал, которым подрядчику уходило приглашение, — для окна с сообщением. */
  const channelOf = (supplierId: string) =>
    tender.invites.find((i) => i.supplierId === supplierId)?.channel;

  /** Валюты, которые реально встречаются в ответах. */
  const replyCurrencies = [
    ...new Set(replies.map((r) => r.currency).filter(Boolean)),
  ] as string[];

  const visibleReplies = replies
    .filter((r) => {
      const q = replySearch.trim().toLowerCase();
      if (q && !r.supplier.name.toLowerCase().includes(q)) return false;
      if (currencyFilter && r.currency !== currencyFilter) return false;
      if (transitFilter === 'known' && r.transitDays == null) return false;
      if (transitFilter === 'unknown' && r.transitDays != null) return false;
      if (replyStatusFilter === 'selected' && !r.isSelected) return false;
      if (replyStatusFilter === 'declined' && r.accepted !== false)
        return false;
      if (replyStatusFilter === 'late' && !r.isLate) return false;
      if (replyStatusFilter === 'ambiguous' && !isAmbiguous(r)) return false;
      if (onlyPriced && r.amount == null) return false;
      // Отметки сравнения могли быть сняты — тогда отбор по ним молча
      // прятал бы вообще всё, а снять его было бы уже нечем.
      if (onlyCompared && compareIds.size > 0 && !compareIds.has(r.id))
        return false;
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'price') {
        // Сравниваем приведённые к валюте тендера суммы: 197 500 CNY и
        // 31 000 USD без приведения встали бы в обратном порядке. Приведение —
        // существующая функция comparable, курсы не трогаем.
        const pa = comparable(a.amount, a.currency, tender.currency);
        const pb = comparable(b.amount, b.currency, tender.currency);
        if (pa == null && pb == null) return 0;
        if (pa == null) return 1;
        if (pb == null) return -1;
        return pa - pb;
      }
      if (sortBy === 'transit') {
        const ta = a.transitDays ?? Number.POSITIVE_INFINITY;
        const tb = b.transitDays ?? Number.POSITIVE_INFINITY;
        return ta - tb;
      }
      if (sortBy === 'reliability') {
        const ra = directory[a.supplierId]?.scorecard?.reliability ?? -1;
        const rb = directory[b.supplierId]?.scorecard?.reliability ?? -1;
        return rb - ra;
      }
      return 0;
    });

  const replyFiltersActive =
    !!replySearch.trim() ||
    !!currencyFilter ||
    transitFilter !== 'all' ||
    replyStatusFilter !== 'all' ||
    onlyPriced ||
    (onlyCompared && compareIds.size > 0);

  const resetReplyFilters = () => {
    setReplySearch('');
    setCurrencyFilter('');
    setTransitFilter('all');
    setReplyStatusFilter('all');
    setOnlyPriced(false);
    setOnlyCompared(false);
  };

  const toggleCompare = (replyId: string) =>
    setCompareIds((prev) => {
      const next = new Set(prev);
      if (next.has(replyId)) next.delete(replyId);
      else next.add(replyId);
      return next;
    });

  const compared = replies.filter((r) => compareIds.has(r.id));

  /**
   * Рекомендация ИИ: самого подрядчика выбирает бэкенд
   * (`recommendedSupplierId`). Здесь только раскладываем по полкам то, что
   * уже есть в его ответе, — выводы не придумываются.
   */
  const recommendedReply =
    replies.find((r) => r.supplierId === tender.recommendedSupplierId) ?? null;
  const recommendedComparable = recommendedReply
    ? comparable(
        recommendedReply.amount,
        recommendedReply.currency,
        tender.currency,
      )
    : null;
  /** Насколько рекомендованный дешевле следующего по приведённой цене. */
  const recommendedGapPct = (() => {
    if (!recommendedReply || recommendedComparable == null) return null;
    const others = replies
      .filter((r) => r.id !== recommendedReply.id && r.amount != null)
      .map((r) => comparable(r.amount, r.currency, tender.currency))
      .filter((v): v is number => v != null && v > 0)
      .sort((a, b) => a - b);
    if (others.length === 0 || others[0] <= recommendedComparable) return null;
    return Math.round(((others[0] - recommendedComparable) / others[0]) * 100);
  })();

  /** Чем выделяется рекомендованное предложение — только факты из его ответа. */
  const recommendedPros = recommendedReply
    ? [
        recommendedGapPct != null
          ? `Самая низкая сопоставимая стоимость — на ${recommendedGapPct}% ниже следующего предложения`
          : null,
        recommendedReply.rank === 1 ? 'Первое место в ранжировании' : null,
        recommendedReply.transitDays != null
          ? `Срок доставки указан: ${recommendedReply.transitDays} дн`
          : null,
        recommendedReply.conditions ? 'Условия перевозки приведены' : null,
      ].filter(Boolean)
    : [];

  /** На что обратить внимание — тоже из полей ответа, без домыслов. */
  const recommendedRisks = recommendedReply
    ? [
        recommendedReply.isLate ? 'Ставка получена после дедлайна' : null,
        isAmbiguous(recommendedReply)
          ? `Названо несколько цен (${recommendedReply.priceOptions!.length}) — условия у них разные`
          : null,
        recommendedReply.transitDays == null ? 'Срок доставки не назван' : null,
        !recommendedReply.conditions ? 'Условия перевозки не описаны' : null,
        recommendedReply.currency &&
        tender.currency &&
        recommendedReply.currency !== tender.currency &&
        recommendedComparable == null
          ? 'Курс к валюте запроса неизвестен — сравнить напрямую нельзя'
          : null,
        recommendedReply.aiConfidence != null &&
        Number(recommendedReply.aiConfidence) < 0.7
          ? 'Разбор сообщения неуверенный — сверьте с исходным текстом'
          : null,
      ].filter(Boolean)
    : [];

  return (
    <div className="w-full space-y-4">
      <button
        onClick={() => navigate('/rate-requests')}
        className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1.5"
      >
        <ArrowLeft size={13} /> К запросам
      </button>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Считаем прямо из состояния навигации, а не кладём в useState через
          эффект: лишнее состояние здесь дало бы каскадный рендер и ничего не
          добавило — текст целиком выводится из того, с чем сюда пришли. */}
      {attachmentsFailed?.length ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Запрос создан, но не приложились файлы:{' '}
          <b>{attachmentsFailed.join(', ')}</b>. Приложите их здесь — повторная
          отправка формы создала бы второй такой же запрос.
        </div>
      ) : null}

      {/* ── Параметры запроса ── */}
      <Card className="py-4">
        <CardContent className="space-y-3 px-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <MapPin size={16} className="shrink-0 text-primary" />
                <span className="text-base font-bold">{tender.origin}</span>
                <span className="text-muted-foreground">→</span>
                <span className="text-base font-bold">
                  {tender.destination}
                </span>
                {tender.mode && (
                  <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">
                    {TENDER_MODE_LABELS[tender.mode]}
                  </span>
                )}
                <span
                  className={cn(
                    'rounded-full border px-2 py-0.5 text-xs font-medium',
                    st.cls,
                  )}
                >
                  {st.label}
                </span>
              </div>
              {(tender.originCountry || tender.destinationCountry) && (
                <div className="mt-1 text-xs text-muted-foreground">
                  {tender.originCountry ?? '?'} →{' '}
                  {tender.destinationCountry ?? '?'}
                </div>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {sendingInBackground && (
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Loader2 size={12} className="animate-spin" />
                  отправлено {sentCount} из {tender.invites.length}
                </span>
              )}
              {!isClosed && !decided && (
                <button
                  onClick={closeTender}
                  disabled={closing}
                  title="Закрыть запрос — напоминания по нему больше не уходят"
                  className="flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs transition-colors hover:bg-muted/50 disabled:opacity-40"
                >
                  {closing ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <X size={13} />
                  )}
                  Закрыть запрос
                </button>
              )}
              {canSend && (
                <button
                  onClick={send}
                  disabled={sending}
                  className="flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40"
                >
                  {sending ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Send size={13} />
                  )}
                  Отправить ({pendingCount})
                </button>
              )}
            </div>
          </div>

          {/* Главное о перевозке — всегда на виду. */}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {/* Дата погрузки — @db.Date (UTC-полночь): без timeZone съезжает на день назад */}
            {tender.loadingDate && (
              <span className="flex items-center gap-1">
                <Calendar size={11} /> Погрузка:{' '}
                {new Date(tender.loadingDate).toLocaleDateString('ru-RU', {
                  timeZone: 'UTC',
                })}
              </span>
            )}
            {tender.cargoType && (
              <span>
                📦 {tender.cargoType}
                {tender.cargo ? ` — ${tender.cargo}` : ''}
              </span>
            )}
            {tender.weightKg && (
              <span>
                ⚖️ {Number(tender.weightKg).toLocaleString('ru-RU')} кг
              </span>
            )}
            {/* Объём есть только у сборных грузов: у старых запросов и у фур с
                контейнерами он пуст, и это правда, а не пробел. */}
            {tender.volumeM3 && (
              <span>
                📏 {Number(tender.volumeM3).toLocaleString('ru-RU')} м³
              </span>
            )}
            {tender.vehicleType && (
              <span className="flex items-center gap-1">
                <Truck size={11} /> {tender.vehicleType}
                {tender.vehicleCount ? ` × ${tender.vehicleCount}` : ''}
              </span>
            )}
            {tender.incoterms && <span>📑 {tender.incoterms}</span>}
            {tender.hazardClass && (
              <span className="text-red-600">☣️ {tender.hazardClass}</span>
            )}
            {tender.temperatureRegime && (
              <span className="text-sky-600">🌡 {tender.temperatureRegime}</span>
            )}
            {tender.bidDeadline && (
              <span
                className={cn(
                  'flex items-center gap-1',
                  new Date(tender.bidDeadline) < new Date() && 'text-red-600',
                )}
              >
                <Clock size={11} /> приём ставок до:{' '}
                {new Date(tender.bidDeadline).toLocaleString('ru-RU', {
                  day: '2-digit',
                  month: '2-digit',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            )}
          </div>

          {/* Файлы с деталями перевозки — уходят каждому подрядчику */}
          {(tender.attachments?.length || !isSent) && (
            <div className="flex flex-wrap items-center gap-2">
              {tender.attachments?.map((a) => (
                <span
                  key={a.id}
                  className="inline-flex items-center gap-1.5 rounded-lg border py-1 pl-2 pr-1 text-xs"
                >
                  <Paperclip size={11} className="text-muted-foreground" />
                  <a
                    href={tenderApi.tenders.attachmentUrl(a.id)}
                    className="max-w-[220px] truncate hover:underline"
                    title={a.name}
                  >
                    {a.name}
                  </a>
                  {!isSent && (
                    <button
                      onClick={() => removeAttachment(a.id)}
                      className="px-0.5 text-muted-foreground hover:text-foreground"
                      title="Убрать файл"
                    >
                      <X size={11} />
                    </button>
                  )}
                </span>
              ))}
              {!isSent && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-xs transition-colors hover:bg-muted/50">
                  {uploading ? (
                    <Loader2 size={11} className="animate-spin" />
                  ) : (
                    <Paperclip size={11} />
                  )}
                  Прикрепить файл
                  <input
                    type="file"
                    multiple
                    className="hidden"
                    disabled={uploading}
                    onChange={(e) => {
                      addAttachments([...(e.target.files ?? [])]);
                      e.target.value = '';
                    }}
                  />
                </label>
              )}
            </div>
          )}

          {/* Второстепенные параметры — под раскрытием: их читают раз, а место
              они занимали всегда. */}
          <div className="border-t pt-2">
            <button
              type="button"
              onClick={() => setParamsOpen((v) => !v)}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              {paramsOpen ? (
                <ChevronDown size={13} />
              ) : (
                <ChevronRight size={13} />
              )}
              Подробные параметры запроса
            </button>
            {paramsOpen && (
              <div className="mt-2.5 grid gap-1.5 lg:grid-cols-2">
                {tender.hsCodes && (
                  <ParamRow label="Код ТНВЭД" value={tender.hsCodes} />
                )}
                {tender.cargoValue && (
                  <ParamRow
                    label="Стоимость груза"
                    value={money(tender.cargoValue, tender.currency)}
                  />
                )}
                {tender.loadingMethod && (
                  <ParamRow
                    label="Способ погрузки"
                    value={tender.loadingMethod}
                  />
                )}
                {tender.packaging && (
                  <ParamRow
                    label="Упаковка"
                    value={`${tender.packaging}${tender.packagingNote ? ` (${tender.packagingNote})` : ''}`}
                  />
                )}
                {tender.exportCustoms && (
                  <ParamRow
                    label="Экспортное оформление"
                    value={tender.exportCustoms}
                  />
                )}
                {tender.importCustoms && (
                  <ParamRow
                    label="Импортное оформление"
                    value={tender.importCustoms}
                  />
                )}
                {tender.originIndex && (
                  <ParamRow
                    label="Индекс отправления"
                    value={tender.originIndex}
                  />
                )}
                {tender.destinationIndex && (
                  <ParamRow
                    label="Индекс назначения"
                    value={tender.destinationIndex}
                  />
                )}
                {tender.conditions && (
                  <ParamRow label="Особые условия" value={tender.conditions} />
                )}
                {tender.comment && (
                  <ParamRow label="Комментарий" value={tender.comment} />
                )}
                <ParamRow
                  label="Создан"
                  value={new Date(tender.createdAt).toLocaleString('ru-RU', {
                    timeZone: 'Asia/Tashkent',
                  })}
                />
                {tender.closedAt && (
                  <ParamRow
                    label="Закрыт"
                    value={new Date(tender.closedAt).toLocaleString('ru-RU', {
                      timeZone: 'Asia/Tashkent',
                    })}
                  />
                )}

                {/* Удаление стоит особняком и выглядит скромно: это не рабочее
                    действие, а крайняя мера, и рядом с «Отправить» ему не место. */}
                {getUser()?.isAdmin && (
                  <div className="mt-1 border-t pt-2 lg:col-span-2">
                    <button
                      onClick={removeTender}
                      disabled={deleting}
                      title="Стереть запрос насовсем — вместе с приглашениями, ставками и файлами"
                      className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-red-600 disabled:opacity-40"
                    >
                      {deleting ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Trash2 size={12} />
                      )}
                      Удалить запрос насовсем
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ── Рассылка ── */}
      <Card className="py-4">
        <CardContent className="space-y-3 px-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Рассылка подрядчикам</h2>
            {replyRate != null && (
              <span className="text-xs text-muted-foreground">
                Ответили {replyRate}% от доставленных
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            <StatTile label="Приглашено" value={tender.invites.length} />
            <StatTile
              label="Доставлено"
              value={sentCount}
              tone="text-green-700"
            />
            <StatTile
              label="Ошибки доставки"
              value={errorCount}
              tone={errorCount > 0 ? 'text-red-600' : undefined}
              icon={errorCount > 0 ? <AlertTriangle size={10} /> : undefined}
            />
            <StatTile
              label="Получено ответов"
              value={repliedCount}
              tone="text-primary"
            />
            <StatTile label="Ждём ответа" value={awaitingCount} />
          </div>

          {unreadTotal > 0 && (
            <div className="flex items-center gap-1.5 text-xs text-blue-600">
              <MessageSquare size={12} /> Новых сообщений: {unreadTotal}
            </div>
          )}

          {/* Список свёрнут: на запросе в полсотни подрядчиков он отодвигал
              таблицу ответов на две тысячи пикселей вниз, а открывают карточку
              ради неё. Всё, ради чего в него заглядывают, видно в плитках. */}
          <div className="border-t pt-2">
            <button
              type="button"
              onClick={() => setInvitesOpen((v) => !v)}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              {invitesOpen ? (
                <ChevronDown size={13} />
              ) : (
                <ChevronRight size={13} />
              )}
              Список подрядчиков ({tender.invites.length})
            </button>

            {invitesOpen && (
              <div className="mt-2 divide-y rounded-xl border border-border">
                {tender.invites.map((inv) => {
                  const d = DELIVERY[inv.deliveryStatus];
                  const answered = tender.replies.some(
                    (r) => r.supplierId === inv.supplierId,
                  );
                  return (
                    <div
                      key={inv.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <span className="text-sm font-medium">
                          {inv.supplier.name}
                        </span>
                        {inv.supplier.telegramUsername && (
                          <span className="ml-2 text-xs text-muted-foreground">
                            @{inv.supplier.telegramUsername.replace('@', '')}
                          </span>
                        )}
                        {inv.errorMessage && (
                          <div
                            className="mt-0.5 flex items-center gap-1 text-xs text-red-600"
                            title={String(inv.errorMessage)}
                          >
                            <AlertTriangle size={11} />
                            {error_msg(inv.errorMessage)}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-3 text-xs">
                        <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">
                          {CHANNEL_LABEL[inv.channel] ?? inv.channel}
                        </span>
                        {inv.telegramAccount && (
                          <span className="hidden text-muted-foreground sm:inline">
                            {inv.telegramAccount.phone}
                          </span>
                        )}
                        {inv.sentAt && (
                          <span className="hidden text-muted-foreground lg:inline">
                            {new Date(inv.sentAt).toLocaleString('ru-RU', {
                              timeZone: 'Asia/Tashkent',
                              day: '2-digit',
                              month: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                        {inv.reminderCount > 0 && (
                          <span
                            className="flex items-center gap-1 text-amber-600"
                            title="Напоминаний отправлено"
                          >
                            <Clock size={11} /> {inv.reminderCount}
                          </span>
                        )}
                        <span className={cn('font-medium', d.cls)}>
                          {d.label}
                        </span>
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5',
                            answered
                              ? 'bg-green-50 text-green-700'
                              : 'bg-muted text-muted-foreground',
                          )}
                        >
                          {answered ? 'ответил' : 'без ответа'}
                        </span>
                        <ChatButton
                          unread={unread[inv.supplier.id] ?? 0}
                          onClick={() =>
                            setChatWith({
                              id: inv.supplier.id,
                              name: inv.supplier.name,
                            })
                          }
                        />
                      </div>
                    </div>
                  );
                })}
                {tender.invites.length === 0 && (
                  <div className="py-6 text-center text-sm text-muted-foreground">
                    Подрядчики не добавлены
                  </div>
                )}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ── Рекомендация ИИ ── */}
      {recommendedReply && !decided && !awardPending && (
        <Card className="border-violet-200 py-4">
          <CardContent className="space-y-3 px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-violet-700">
                <Sparkles size={14} /> Рекомендация ИИ
              </h2>
              <button
                type="button"
                onClick={() => {
                  if (openDetailsId === recommendedReply.id) {
                    setOpenDetailsId(null);
                    return;
                  }
                  // Строка с подробностями живёт в таблице: если отбор её
                  // прячет, кнопка выглядела бы неработающей.
                  if (!visibleReplies.some((x) => x.id === recommendedReply.id))
                    resetReplyFilters();
                  setOpenDetailsId(recommendedReply.id);
                }}
                className="text-xs text-violet-700 hover:underline"
              >
                Подробности предложения
              </button>
            </div>

            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span className="text-sm font-semibold">
                {recommendedReply.supplier.name}
              </span>
              <span className="text-base font-bold">
                {money(recommendedReply.amount, recommendedReply.currency)}
              </span>
              {recommendedComparable != null &&
                recommendedReply.currency !== tender.currency && (
                  <span className="text-xs text-muted-foreground">
                    ≈{' '}
                    {money(Math.round(recommendedComparable), tender.currency)}
                  </span>
                )}
              <span className="text-xs text-muted-foreground">
                {recommendedReply.transitDays != null
                  ? `${recommendedReply.transitDays} дн в пути`
                  : 'срок не указан'}
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Чем выделяется
                </div>
                {recommendedPros.length > 0 ? (
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {recommendedPros.map((p) => (
                      <li key={String(p)} className="flex gap-1.5">
                        <CheckCircle2
                          size={12}
                          className="mt-0.5 shrink-0 text-green-600"
                        />
                        {p}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Преимуществ по заполненным полям не видно.
                  </p>
                )}
              </div>
              <div>
                <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  На что обратить внимание
                </div>
                {recommendedRisks.length > 0 ? (
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {recommendedRisks.map((p) => (
                      <li key={String(p)} className="flex gap-1.5">
                        <AlertTriangle
                          size={12}
                          className="mt-0.5 shrink-0 text-amber-600"
                        />
                        {p}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Замечаний по заполненным полям нет.
                  </p>
                )}
              </div>
            </div>

            <p className="border-t pt-2 text-[11px] text-muted-foreground">
              Подрядчика выбирает ранжирование на сервере; перечисленное выше —
              факты из его ответа, а не отдельное мнение модели. Процент у
              ответов — уверенность разбора сообщения, а не надёжность
              подрядчика.
            </p>
          </CardContent>
        </Card>
      )}

      {/* ── Ответы и ставки ── */}
      <Card className="py-4">
        <CardContent className="space-y-3 px-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">
              Ответы и ставки ({replies.length})
            </h2>
            {visibleReplies.length !== replies.length && (
              <span className="text-xs text-muted-foreground">
                показано {visibleReplies.length}
              </span>
            )}
            <span className="ml-auto flex flex-wrap items-center gap-2">
              {tender.improvementRequestedAt && (
                <span className="text-xs text-muted-foreground">
                  Торг проведён
                  {tender.improvementDeadline
                    ? ` · до ${new Date(tender.improvementDeadline).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
                    : ''}
                </span>
              )}
              {canImprove && (
                <button
                  onClick={requestImprovement}
                  disabled={improving}
                  title="Тем, кто дороже лидера, уйдёт «готовы улучшить?». Лидера не трогаем. Раунд один."
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium transition-colors hover:border-primary hover:bg-primary hover:text-primary-foreground disabled:opacity-40"
                >
                  {improving ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <TrendingDown size={12} />
                  )}
                  Запросить лучшую цену
                </button>
              )}
            </span>
          </div>

          {awardPending && (
            <p className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-700">
              Предложение отправлено победителю. Остальным ничего не сообщаем,
              пока он не подтвердит
              {tender.awardDeadline
                ? ` — ждём до ${new Date(tender.awardDeadline).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
                : ''}
              .
            </p>
          )}

          {/* Рыночный ориентир: всегда с размером выборки, чтобы не выглядеть точнее, чем есть. */}
          {benchmark && (
            <div className="flex items-start gap-1.5 text-xs">
              <BarChart3
                size={12}
                className="mt-0.5 shrink-0 text-muted-foreground"
              />
              {benchmarkUsable(benchmark) ? (
                <p className="text-muted-foreground">
                  Ориентир
                  {benchmark.level === 'country'
                    ? ` по направлению ${benchmark.scope}`
                    : ''}
                  : медиана закупок{' '}
                  <span className="font-medium text-foreground">
                    {money(benchmark.medianPurchase, benchmark.currency)}
                  </span>
                  {benchmark.lastPurchase != null && (
                    <>
                      {' '}
                      · последняя{' '}
                      {money(benchmark.lastPurchase, benchmark.currency)}
                    </>
                  )}
                  {benchmark.minBid != null && benchmark.maxBid != null && (
                    <>
                      {' '}
                      · ставки {money(benchmark.minBid, null)}–
                      {money(benchmark.maxBid, benchmark.currency)}
                    </>
                  )}
                  {' · '}
                  <span className={cn(!benchmark.reliable && 'text-amber-700')}>
                    {benchmark.reliable
                      ? `по ${benchmark.purchases} закупкам за ${benchmark.days} дн`
                      : `мало данных: ${benchmark.purchases} закупк${benchmark.purchases === 1 ? 'а' : 'и'}`}
                  </span>
                </p>
              ) : (
                <p className="text-muted-foreground">
                  По этому маршруту истории закупок пока нет — ориентир
                  появится, когда наберутся сделки.
                </p>
              )}
            </div>
          )}

          {/* Панель инструментов */}
          {replies.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              <div className="relative min-w-[13rem] flex-1">
                <Search
                  size={13}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  value={replySearch}
                  onChange={(e) => setReplySearch(e.target.value)}
                  placeholder="Поиск подрядчика"
                  className="h-9 w-full rounded-lg border border-border bg-background pl-8 pr-2.5 text-sm outline-none transition-colors focus-visible:border-ring"
                />
              </div>
              {replyCurrencies.length > 1 && (
                <select
                  value={currencyFilter}
                  onChange={(e) => setCurrencyFilter(e.target.value)}
                  className="h-9 rounded-lg border border-border bg-background px-2 text-xs outline-none"
                  title="Валюта ставки"
                >
                  <option value="">Все валюты</option>
                  {replyCurrencies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              )}
              <select
                value={transitFilter}
                onChange={(e) => setTransitFilter(e.target.value)}
                className="h-9 rounded-lg border border-border bg-background px-2 text-xs outline-none"
                title="Срок доставки"
              >
                <option value="all">Любой срок</option>
                <option value="known">Срок указан</option>
                <option value="unknown">Срок не указан</option>
              </select>
              <select
                value={replyStatusFilter}
                onChange={(e) => setReplyStatusFilter(e.target.value)}
                className="h-9 rounded-lg border border-border bg-background px-2 text-xs outline-none"
                title="Статус ответа"
              >
                <option value="all">Любой статус</option>
                <option value="selected">Выбран</option>
                <option value="declined">Отказ</option>
                <option value="late">После дедлайна</option>
                <option value="ambiguous">Несколько цен</option>
              </select>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="h-9 rounded-lg border border-border bg-background px-2 text-xs outline-none"
                title="Порядок строк"
              >
                <option value="rank">По рангу (сервер)</option>
                <option value="price">По сопоставимой цене</option>
                <option value="transit">По сроку доставки</option>
                <option value="reliability">По надёжности</option>
              </select>
              <label className="flex cursor-pointer select-none items-center gap-1.5 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  className="accent-primary"
                  checked={onlyPriced}
                  onChange={(e) => setOnlyPriced(e.target.checked)}
                />
                только с ценой
              </label>
              {compareIds.size > 0 && (
                <label className="flex cursor-pointer select-none items-center gap-1.5 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    className="accent-primary"
                    checked={onlyCompared}
                    onChange={(e) => setOnlyCompared(e.target.checked)}
                  />
                  только отмеченные ({compareIds.size})
                </label>
              )}
              {replyFiltersActive && (
                <button
                  type="button"
                  onClick={resetReplyFilters}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  сбросить
                </button>
              )}
            </div>
          )}

          {/* Сравнение отмеченных предложений */}
          {compared.length >= 2 && (
            <div className="overflow-x-auto rounded-xl border border-border">
              <div className="flex items-center justify-between gap-2 border-b bg-muted/30 px-3 py-2">
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  <Scale size={12} className="text-primary" /> Сравнение (
                  {compared.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCompareIds(new Set());
                    setOnlyCompared(false);
                  }}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  снять отметки
                </button>
              </div>
              <table className="w-full text-xs">
                <tbody className="divide-y">
                  {(
                    [
                      [
                        'Подрядчик',
                        (r: TenderReplyRow) => (
                          <span className="font-medium">{r.supplier.name}</span>
                        ),
                      ],
                      [
                        'Стоимость',
                        (r: TenderReplyRow) => (
                          <span className="font-semibold">
                            {money(r.amount, r.currency)}
                          </span>
                        ),
                      ],
                      [
                        'Сопоставимая',
                        (r: TenderReplyRow) => {
                          const c = comparable(
                            r.amount,
                            r.currency,
                            tender.currency,
                          );
                          return c == null ? (
                            <span className="text-muted-foreground">—</span>
                          ) : (
                            `≈ ${money(Math.round(c), tender.currency)}`
                          );
                        },
                      ],
                      [
                        'Срок доставки',
                        (r: TenderReplyRow) =>
                          r.transitDays != null
                            ? `${r.transitDays} дн`
                            : 'не указан',
                      ],
                      [
                        'База цены',
                        (r: TenderReplyRow) =>
                          r.priceBasis
                            ? PRICE_BASIS_LABELS[r.priceBasis]
                            : 'не указана',
                      ],
                      [
                        'Вариантов цены',
                        (r: TenderReplyRow) =>
                          String(r.priceOptions?.length ?? 1),
                      ],
                      [
                        'Условия',
                        (r: TenderReplyRow) => r.conditions || 'не описаны',
                      ],
                      [
                        'Риски',
                        (r: TenderReplyRow) =>
                          [
                            r.isLate ? 'после дедлайна' : null,
                            isAmbiguous(r) ? 'несколько цен' : null,
                            r.accepted === false ? 'отказ' : null,
                          ]
                            .filter(Boolean)
                            .join(', ') || 'нет',
                      ],
                    ] as [string, (r: TenderReplyRow) => React.ReactNode][]
                  ).map(([label, render]) => (
                    <tr key={label}>
                      <th className="w-36 bg-muted/20 px-3 py-2 text-left align-top font-medium text-muted-foreground">
                        {label}
                      </th>
                      {compared.map((r) => (
                        <td
                          key={r.id}
                          className="min-w-[11rem] px-3 py-2 align-top"
                        >
                          {render(r)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {replies.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              Ответов пока нет — придут из Telegram
            </div>
          ) : visibleReplies.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
              Под эти условия ни один ответ не подходит
              <div className="mt-2">
                <button
                  type="button"
                  onClick={resetReplyFilters}
                  className="text-xs text-primary hover:underline"
                >
                  Сбросить фильтры
                </button>
              </div>
            </div>
          ) : (
            <div
              className={cn(
                '-mx-5 overflow-x-auto',
                // Шапка прилипает только там, где есть к чему прилипать:
                // на длинном списке включаем собственную прокрутку таблицы.
                visibleReplies.length > 10 && 'max-h-[70vh] overflow-y-auto',
              )}
            >
              <table className="w-full min-w-[60rem] text-sm">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b bg-muted text-xs text-muted-foreground">
                    <th className="w-10 px-2 py-2 text-center font-medium">
                      <span title="Отметить для сравнения">
                        <Scale size={12} className="mx-auto" />
                      </span>
                    </th>
                    <th className="w-10 px-2 py-2 text-left font-medium">#</th>
                    <th className="px-3 py-2 text-left font-medium">
                      Подрядчик
                    </th>
                    <th className="px-3 py-2 text-right font-medium">
                      Стоимость
                    </th>
                    <th className="px-3 py-2 text-right font-medium">
                      Сопоставимая
                    </th>
                    <th className="px-3 py-2 text-right font-medium">Срок</th>
                    <th className="px-3 py-2 text-left font-medium">Условия</th>
                    <th className="px-3 py-2 text-center font-medium">
                      ИИ-разбор
                    </th>
                    <th className="px-3 py-2 text-right font-medium">
                      Действия
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {visibleReplies.map((r) => {
                    const recommended =
                      tender.recommendedSupplierId === r.supplierId;
                    const ambiguous = isAmbiguous(r);
                    const detailsOpen = openDetailsId === r.id;
                    const conv = comparable(
                      r.amount,
                      r.currency,
                      tender.currency,
                    );
                    const crossCurrency = !!(
                      r.currency &&
                      tender.currency &&
                      r.currency !== tender.currency
                    );
                    const dir = directory[r.supplierId];
                    const trail = priceTrail(tender.bids ?? [], r.supplierId);
                    const dev = deviationPct(r, tender.currency, benchmark);
                    return (
                      <Fragment key={r.id}>
                        <tr
                          className={cn(
                            'transition-colors hover:bg-muted/30',
                            recommended && !decided && 'bg-violet-50/50',
                            r.isSelected && 'bg-green-50/60',
                            compareIds.has(r.id) && 'bg-primary/5',
                          )}
                        >
                          <td className="px-2 py-3 text-center align-top">
                            <input
                              type="checkbox"
                              className="accent-primary"
                              checked={compareIds.has(r.id)}
                              onChange={() => toggleCompare(r.id)}
                              title="Отметить для сравнения (на выбор победителя не влияет)"
                            />
                          </td>
                          <td className="px-2 py-3 align-top text-muted-foreground">
                            {r.rank ?? '—'}
                          </td>
                          <td className="px-3 py-3 align-top">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-medium">
                                {r.supplier.name}
                              </span>
                              {recommended && !decided && (
                                <Sparkles
                                  size={12}
                                  className="text-violet-500"
                                />
                              )}
                              {r.isSelected && (
                                <Trophy size={12} className="text-green-600" />
                              )}
                              {r.isLate && (
                                <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                                  после дедлайна
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                              {dir?.country && <span>{dir.country}</span>}
                              {channelOf(r.supplierId) && (
                                <span>
                                  {CHANNEL_LABEL[channelOf(r.supplierId)!] ??
                                    channelOf(r.supplierId)}
                                </span>
                              )}
                              {dir?.scorecard?.reliability != null && (
                                <span
                                  className="inline-flex items-center gap-0.5"
                                  title="Надёжность подрядчика по истории запросов"
                                >
                                  <ShieldCheck size={10} />
                                  {dir.scorecard.reliability}
                                </span>
                              )}
                              {dir?.scorecard?.wins != null &&
                                dir.scorecard.wins > 0 && (
                                  <span>перевозок {dir.scorecard.wins}</span>
                                )}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1">
                              {r.accepted === false && (
                                <span className="text-xs text-red-500">
                                  отказ
                                </span>
                              )}
                              {r.declineReason && (
                                <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] text-red-700">
                                  {DECLINE_REASON_LABELS[r.declineReason]}
                                </span>
                              )}
                              {r.awardStatus && (
                                <span
                                  className={cn(
                                    'rounded border px-1.5 py-0.5 text-[10px] font-medium',
                                    AWARD_BADGE[r.awardStatus],
                                  )}
                                >
                                  {AWARD_STATUS_LABELS[r.awardStatus]}
                                </span>
                              )}
                            </div>
                            {/* Источник истины — исходное сообщение подрядчика. */}
                            <button
                              onClick={() => setOpenRawId(r.id)}
                              className="mt-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                            >
                              <Mail size={11} /> Исходное сообщение
                            </button>
                          </td>

                          <td className="whitespace-nowrap px-3 py-3 text-right align-top">
                            <div className="text-base font-semibold">
                              {money(r.amount, r.currency)}
                            </div>
                            {r.priceBasis && (
                              <div className="text-[11px] text-muted-foreground">
                                {PRICE_BASIS_LABELS[r.priceBasis]}
                              </div>
                            )}
                            {/* Динамика торга: без неё прежняя цена исчезала при
                                новой ставке и экономия была не видна. */}
                            {trail.length >= 2 &&
                              (() => {
                                const first = trail[0];
                                const last = trail[trail.length - 1];
                                const down = last.amount < first.amount;
                                return (
                                  <div
                                    className="text-[11px] text-muted-foreground"
                                    title={`Все присланные ставки: ${trail
                                      .map((t) =>
                                        Number(t.amount).toLocaleString(
                                          'ru-RU',
                                        ),
                                      )
                                      .join(' → ')}`}
                                  >
                                    было{' '}
                                    {Number(first.amount).toLocaleString(
                                      'ru-RU',
                                    )}
                                    {trail.length > 2 &&
                                      ` (ставок: ${trail.length})`}
                                    {down && (
                                      <span className="font-medium text-green-700">
                                        {' '}
                                        −
                                        {Math.round(
                                          ((first.amount - last.amount) /
                                            first.amount) *
                                            100,
                                        )}
                                        %
                                      </span>
                                    )}
                                  </div>
                                );
                              })()}
                            {/* Отклонение от рыночного ориентира — только заметное (≥15%). */}
                            {dev != null && Math.abs(dev) >= 15 && (
                              <div
                                className={cn(
                                  'text-[11px] font-medium',
                                  dev > 0 ? 'text-amber-700' : 'text-green-700',
                                )}
                                title={`Медиана закупок по маршруту: ${money(benchmark?.medianPurchase ?? null, benchmark?.currency ?? null)}`}
                              >
                                {dev > 0 ? '↑ выше' : '↓ ниже'} ориентира на{' '}
                                {Math.abs(Math.round(dev))}%
                              </div>
                            )}
                            {/* Несколько цен при разных условиях — выбор за логистом, не за ИИ. */}
                            {ambiguous && (
                              <button
                                type="button"
                                onClick={() =>
                                  setOpenDetailsId(detailsOpen ? null : r.id)
                                }
                                className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 hover:underline"
                              >
                                <AlertTriangle size={11} /> вариантов:{' '}
                                {r.priceOptions!.length}
                              </button>
                            )}
                          </td>

                          <td className="whitespace-nowrap px-3 py-3 text-right align-top text-xs">
                            {!crossCurrency ? (
                              <span className="text-muted-foreground">—</span>
                            ) : conv != null ? (
                              <span title="Приведено к валюте запроса по справочному курсу">
                                ≈ {money(Math.round(conv), tender.currency)}
                              </span>
                            ) : (
                              <span className="text-amber-700">
                                курс неизвестен
                              </span>
                            )}
                          </td>

                          <td className="whitespace-nowrap px-3 py-3 text-right align-top">
                            {r.transitDays != null ? (
                              `${r.transitDays} дн`
                            ) : r.clarifyAskedAt ? (
                              <span
                                className="text-xs text-amber-700"
                                title="Подрядчик не назвал срок — мы уже спросили, ждём ответа"
                              >
                                запросили
                              </span>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                Не указан
                              </span>
                            )}
                          </td>

                          <td className="px-3 py-3 align-top text-xs text-muted-foreground">
                            {r.conditions ? (
                              <>
                                <div className="line-clamp-2 max-w-[22rem]">
                                  {r.conditions}
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenDetailsId(detailsOpen ? null : r.id)
                                  }
                                  className="mt-0.5 inline-flex items-center gap-1 text-[11px] hover:text-foreground"
                                >
                                  {detailsOpen ? (
                                    <ChevronDown size={11} />
                                  ) : (
                                    <ChevronRight size={11} />
                                  )}
                                  {detailsOpen ? 'свернуть' : 'подробнее'}
                                </button>
                              </>
                            ) : (
                              '—'
                            )}
                          </td>

                          <td className="px-3 py-3 text-center align-top text-xs">
                            {r.aiConfidence != null ? (
                              <span
                                className="text-muted-foreground"
                                title="Уверенность разбора сообщения, а не надёжность подрядчика"
                              >
                                {Math.round(Number(r.aiConfidence) * 100)}%
                              </span>
                            ) : (
                              <span
                                className="text-muted-foreground"
                                title="Сообщение не разбиралось ИИ"
                              >
                                нет разбора
                              </span>
                            )}
                          </td>

                          <td className="px-3 py-3 text-right align-top">
                            <div className="flex items-center justify-end gap-2">
                              {r.isSelected ? (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700">
                                  <CheckCircle2 size={13} /> Выбрано
                                </span>
                              ) : !decided && !awardPending ? (
                                <button
                                  onClick={() => select(r.supplierId)}
                                  disabled={selectingId != null}
                                  title="Подрядчику уйдёт запрос подтверждения перевозки"
                                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium transition-colors hover:border-primary hover:bg-primary hover:text-primary-foreground disabled:opacity-40"
                                >
                                  {selectingId === r.supplierId ? (
                                    <Loader2
                                      size={12}
                                      className="animate-spin"
                                    />
                                  ) : (
                                    <Trophy size={12} />
                                  )}
                                  Выбрать
                                </button>
                              ) : null}
                              <ChatButton
                                unread={unread[r.supplierId] ?? 0}
                                onClick={() =>
                                  setChatWith({
                                    id: r.supplierId,
                                    name: r.supplier.name,
                                  })
                                }
                              />
                            </div>
                          </td>
                        </tr>

                        {detailsOpen && (
                          <tr className="bg-muted/20">
                            <td colSpan={9} className="px-5 py-3">
                              <div className="grid gap-4 lg:grid-cols-2">
                                <div className="space-y-1.5">
                                  <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                                    Условия перевозки, как их назвал подрядчик
                                  </div>
                                  <p className="whitespace-pre-wrap break-words text-xs">
                                    {r.conditions || 'Условия не описаны.'}
                                  </p>
                                  {r.clarifyAskedAt && (
                                    <p className="text-[11px] text-amber-700">
                                      Дозапрос отправлен{' '}
                                      {new Date(
                                        r.clarifyAskedAt,
                                      ).toLocaleString('ru-RU', {
                                        timeZone: 'Asia/Tashkent',
                                      })}
                                      {r.clarifyCount > 1
                                        ? ` (раз: ${r.clarifyCount})`
                                        : ''}
                                      .
                                    </p>
                                  )}
                                </div>

                                <div className="space-y-1.5">
                                  <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                                    Цены и база
                                  </div>
                                  <ul className="space-y-0.5 text-xs">
                                    {(r.priceOptions?.length
                                      ? r.priceOptions
                                      : [
                                          {
                                            amount: r.amount,
                                            currency: r.currency,
                                            basis: r.priceBasis,
                                            label: null,
                                          },
                                        ]
                                    ).map((o, k) => (
                                      <li key={k}>
                                        {money(
                                          o.amount,
                                          o.currency ?? r.currency,
                                        )}
                                        {o.basis
                                          ? ` — ${PRICE_BASIS_LABELS[o.basis]}`
                                          : o.label
                                            ? ` — ${o.label}`
                                            : ''}
                                      </li>
                                    ))}
                                  </ul>
                                  {trail.length >= 2 && (
                                    <p className="text-[11px] text-muted-foreground">
                                      История ставок:{' '}
                                      {trail
                                        .map((t) =>
                                          Number(t.amount).toLocaleString(
                                            'ru-RU',
                                          ),
                                        )
                                        .join(' → ')}
                                    </p>
                                  )}
                                  <p className="text-[11px] text-muted-foreground">
                                    Ответ получен{' '}
                                    {new Date(r.receivedAt).toLocaleString(
                                      'ru-RU',
                                      { timeZone: 'Asia/Tashkent' },
                                    )}
                                    .{' '}
                                    {r.aiConfidence != null
                                      ? `Уверенность разбора ${Math.round(Number(r.aiConfidence) * 100)}% — это про чтение сообщения, а не про подрядчика.`
                                      : 'Сообщение не разбиралось ИИ.'}
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() => setOpenRawId(r.id)}
                                    className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
                                  >
                                    <FileText size={11} /> Открыть исходное
                                    сообщение
                                  </button>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Исходное сообщение подрядчика отдельным окном */}
      {openRawId &&
        (() => {
          const r = replies.find((x) => x.id === openRawId);
          if (!r) return null;
          return (
            <RawMessageModal
              reply={r}
              channel={channelOf(r.supplierId)}
              onClose={() => setOpenRawId(null)}
            />
          );
        })()}

      {/* Messages drawer */}
      {chatWith && id && (
        <SupplierChat
          tenderId={id}
          supplier={chatWith}
          onClose={() => setChatWith(null)}
          onRead={refreshUnread}
        />
      )}
    </div>
  );
}
