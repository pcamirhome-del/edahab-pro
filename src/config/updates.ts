export interface AppUpdateEntry {
  version: string;
  date: string;
  items: string[];
}

/**
 * أضف تحديثات البرنامج الجديدة في أعلى هذه المصفوفة فقط.
 * أي تغيير في قيمة version لأحدث عنصر سيُظهر شاشة «ما الجديد؟ 🎉» تلقائياً للمستخدم عند أول فتح.
 */
export const APP_UPDATES: AppUpdateEntry[] = [
  {
    version: '2.2.0',
    date: '2026-12-27',
    items: [
      '⚙️ إعدادات إشعارات لحظية: اختر أعيرة الذهب والعملات اللي يوصلك إشعار عند أي تغيّر فيها، والدولار بقى لحظياً مع أي تغيّر',
    ],
  },
  {
    version: '2.0.0',
    date: '2026-12-27',
    items: [
      'الأسعار بقت حقيقية لحظياً من السوق: ذهب زي eDahab بالحرف، وفضة من سوق الفضة الحقيقي، وعملات البنوك والبنك المركزي، وأخبار اقتصاد محدثة',
    ],
  },
];

export const SEEN_VERSION_STORAGE_KEY = 'edahab_seen_app_version';
