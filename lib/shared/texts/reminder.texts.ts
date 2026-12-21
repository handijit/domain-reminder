import type { TextOverrides } from "@handijitcom/app-kit";

import type { FollowupOutcome, FollowupStatus } from "../../types/followup";
import type { ReminderView, Severity } from "../../types/reminder";
import type { TaskStatus } from "../../types/task";

/**
 * Every text the package shows a user, in Turkish. A program overrides any of them (its
 * sector's words) through app-kit's one pattern: `texts` of the service (`mergeTexts`) and
 * `ReminderTextsProvider` over the panels. `{name}` marks a value filled in at run time
 * (app-kit's `fillText`); programmer errors stay in English and are not here.
 */
const REMINDER_TEXTS = {
  // When a reminder is due, as the inbox and the notifications say it.
  dueIn: "{days} gün kaldı",
  dueToday: "Bugün",
  dueTomorrow: "Yarın",
  overdueBy: "{days} gün gecikti",
  overdueAt: "Süresi geçti",
  threshold: "Sınırda",

  // Notifications.
  summaryTitle: "{count} yeni hatırlatma",
  summaryMore: "ve {count} hatırlatma daha",
  digestTitle: "Günlük hatırlatma özeti",
  digestDue: "Bekleyen: {count}",
  digestOverdue: "Geciken: {count}",
  digestNothing: "Bugün bekleyen hatırlatma yok.",

  // Refusals a user may see, by `ReminderError` reason (`details.reason`).
  errors: {
    notFound:
      "Hatırlatma bulunamadı. Liste başka bir yerde değişmiş olabilir; listeyi yenileyin.",
    notOwn:
      "Bu hatırlatma bir kuraldan geliyor; silinemez ve düzenlenemez. Tamamlandı olarak işaretleyin ya da kuralı Ayarlar'dan kapatın.",
    titleRequired: "Bir başlık yazın.",
    dueRequired: "Hatırlatmanın tarihini ve saatini seçin.",
    invalidDate: "Takvimde var olan bir gün seçin.",
    invalidTarget:
      "Bağlı kayıt tanınmadı. Görevi ya da hatırlatmayı kaydın kendi ekranından açın.",
    taskNotFound:
      "Görev bulunamadı. Başka bir yerde silinmiş olabilir; listeyi yenileyin.",
    taskClosed: "Bu görev kapanmış; değiştirmek için önce yeniden açın.",
    invalidKind: "Görev türü tanınmadı. Görevi kaydın kendi ekranından açın.",
    resultNoteRequired:
      "Bu türdeki görevi tamamlamak için bir sonuç notu yazın.",
    taskAlreadyOpen:
      "Bu kayıtta aynı türde açık bir görev var. Yeni görev açmak yerine onu güncelleyin ya da önce kapatın.",
    followupNotFound:
      "Takip bulunamadı. Başka bir yerde silinmiş olabilir; listeyi yenileyin.",
    followupClosed: "Bu takip kapanmış; değiştirmek için önce yeniden açın.",
    followupDayPast: "Bugünden sonraki bir gün seçin.",
    followupTrigger: "Takip türünü listeden seçin.",
    followupRuleNotFound:
      "Takip kuralı bulunamadı. Silinmiş olabilir; listeyi yenileyin.",
    followupRuleName: "Kurala bir ad yazın.",
    followupNumber: "1 ile {max} arasında bir tam sayı yazın.",
  },
  sourceFailed:
    "“{rule}” kuralı denetlenemedi; bir sonraki denetimde yeniden denenecek.",

  // Tasks.
  taskRuleTitle: "Görevler",
  taskRuleDescription: "Son tarihi yaklaşan ve geçen açık görevler.",
  taskStatuses: {
    open: "Açık",
    done: "Tamamlandı",
    cancelled: "İptal edildi",
  } satisfies Record<TaskStatus, string>,
  tasksTitle: "Görevler",
  taskViewsLabel: "Görev listesi",
  taskSearchLabel: "Görevlerde ara",
  newTask: "Yeni görev",
  taskTitle: "Görev",
  taskDescription: "Açıklama",
  taskDueDate: "Son tarih",
  taskNoDueDate: "Son tarihi yok",
  taskAssignee: "Sorumlu",
  taskUnassigned: "Atanmadı",
  taskResult: "Sonuç notu",
  taskComplete: "Tamamla",
  taskCancel: "İptal et",
  taskReopen: "Yeniden aç",
  taskEdit: "Düzenle",
  taskClosedAt: "{when} kapandı",
  taskMergedNote:
    "Müşteri kayıtları birleştirildi; aynı görev birleşen kayıtta sürüyor.",
  taskEmpty: {
    title: "Görev yok",
    description:
      "Bir kayda bağlı ya da serbest görev eklemek için Yeni görev'i seçin.",
  },

  // Follow-ups.
  followupStatuses: {
    open: "Aranacak",
    contacted: "Arandı",
    retry: "Tekrar ara",
    booked: "Randevu verildi",
    dismissed: "Vazgeçti",
    closed: "Kapandı",
  } satisfies Record<FollowupStatus, string>,
  followupOutcomes: {
    reached: "Ulaşıldı",
    unreachable: "Ulaşılamadı",
    booked: "Randevu verildi",
    declined: "İstemiyor",
  } satisfies Record<FollowupOutcome, string>,
  followupResultTitle: "Arama sonucu · {name}",
  followupResult: "Sonuç",
  followupResultRequired: "Aramanın sonucunu seçin.",
  followupNextDay: "Yeniden aranacak gün",
  followupNextDayHints: {
    reached: "Boş bırakırsanız takip bugünkü gününde listede kalır.",
    unreachable: "Boş bırakırsanız kuraldaki gün sayısı kadar sonra aranır.",
  },
  followupNote: "Not",
  followupSave: "Sonucu kaydet",

  // The inbox.
  panelTitle: "Hatırlatmalar",
  views: {
    due: "Bekleyen",
    upcoming: "Planlanan",
    snoozed: "Ertelenen",
    closed: "Kapanan",
    all: "Tümü",
  } satisfies Record<ReminderView, string>,
  viewsLabel: "Hatırlatma listesi",
  searchLabel: "Hatırlatmalarda ara",
  searchPlaceholder: "Ara",
  severity: {
    info: "Bilgi",
    warning: "Yaklaşıyor",
    critical: "Acil",
  } satisfies Record<Severity, string>,
  done: "Tamamlandı",
  reopen: "Geri aç",
  open: "Kaydı aç",
  remove: "Sil",
  snooze: "Ertele",
  snoozeFor: "“{title}” hatırlatmasını ertele",
  snoozeHour: "1 saat",
  snoozeThreeHours: "3 saat",
  snoozeTomorrow: "Yarın sabah",
  snoozeNextWeek: "Gelecek hafta",
  snoozedUntil: "{when} tarihine ertelendi",
  resolved: "Kendiliğinden kapandı",
  doneAt: "{when} tamamlandı",
  loadMore: "Daha fazla göster",
  loading: "Yükleniyor",
  loadFailed: "Hatırlatmalar yüklenemedi. Yeniden deneyin.",
  retry: "Yeniden dene",
  actionFailed: "İşlem yapılamadı. Yeniden deneyin.",
  newReminder: "Yeni hatırlatma",
  ownReminder: "Kendi hatırlatmam",
  empty: {
    due: {
      title: "Bekleyen hatırlatma yok",
      description:
        "Kuralların bulduğu ve sizin eklediğiniz hatırlatmalar zamanı gelince burada görünür.",
    },
    upcoming: {
      title: "Planlanan hatırlatma yok",
      description:
        "İleri bir tarihe kendi hatırlatmanızı eklemek için Yeni hatırlatma'yı seçin.",
    },
    snoozed: {
      title: "Ertelenen hatırlatma yok",
      description:
        "Ertelediğiniz hatırlatmalar zamanı gelene kadar burada bekler.",
    },
    closed: {
      title: "Kapanan hatırlatma yok",
      description:
        "Tamamladığınız ve kendiliğinden kapanan hatırlatmalar burada listelenir.",
    },
    all: {
      title: "Hatırlatma yok",
      description:
        "Hatırlatmalar kurallardan ya da sizin eklediklerinizden gelir.",
    },
  } satisfies Record<ReminderView, { title: string; description: string }>,
  noMatch: "Aramaya uyan hatırlatma yok.",

  // The user's own reminder form.
  formTitle: "Başlık",
  formNote: "Not",
  formDay: "Tarih",
  formTime: "Saat",
  formRepeat: "Tekrar",
  repeatNone: "Tekrarlanmaz",
  repeatDay: "Her gün",
  repeatWeek: "Her hafta",
  repeatMonth: "Her ay",
  repeatYear: "Her yıl",
  save: "Kaydet",
  cancel: "Vazgeç",

  // Settings.
  rulesTitle: "Hatırlatma kuralları",
  ruleEnabled: "Açık",
  ruleDays: "Kaç gün önce",
  ruleDaysHint: "Virgülle ayırın; 0 tarihin kendisi demektir. Örnek: 30, 7, 0",
  ruleDaysInvalid:
    "Gün sayılarını 0 ile 3650 arasında, virgülle ayırarak yazın.",
  ruleDesktop: "Masaüstü bildirimi",
  ruleOverdue: "Tarih geçince hatırlatmaya devam eder.",
  ruleThreshold: "Sınır aşıldığı sürece listede kalır.",
  ruleRecurring: "Belirlenen aralıklarla tekrarlanır.",
  generalTitle: "Genel",
  settingDesktop: "Masaüstü bildirimleri",
  settingDesktopHint:
    "Program açıkken ya da sistem tepsisindeyken bildirim gösterilir.",
  settingNotifyTime: "Bildirim saati",
  settingNotifyTimeHint: "Tarihe bağlı hatırlatmalar o gün bu saatte görünür.",
  settingDigest: "Günlük özet",
  settingDigestHint: "Her gün bekleyen ve yaklaşan hatırlatmaların özeti.",
  settingDigestTime: "Özet saati",
  settingInvalidTime: "Saati SS:DD biçiminde yazın, örnek 09:00.",
  offlineNote:
    "Hatırlatmalar program açıkken ve sistem tepsisindeyken çalışır; bilgisayar kapalıyken kaçırılanlar program açılınca gösterilir.",
};

/** The texts' shape: a program's override keeps every field's type. */
type ReminderTexts = typeof REMINDER_TEXTS;

/** Texts to override: any field at any depth (app-kit's `TextOverrides`). */
type ReminderTextOverrides = TextOverrides<ReminderTexts>;

export type { ReminderTextOverrides, ReminderTexts };
export { REMINDER_TEXTS };
