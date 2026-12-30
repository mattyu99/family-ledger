const { withAndroidManifest, withDangerousMod, withMainActivity } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const PREVIEW_CODE39_MAP = {
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn', '6': 'nnwwwnnnn', '7': 'nnnwnnwnw', '8': 'wnnwnnwnn', '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn',
  F: 'nnwnwwnnn', G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn',
  K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww', O: 'wnnnwnnwn',
  P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn',
  U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', $: 'nwnwnwnnn',
  '/': 'nwnwnnnwn', '+': 'nwnnnwnwn', '%': 'nnnwnwnwn', '*': 'nwnnwnwnn',
};

/**
 * 產生 Android VectorDrawable XML 格式的 Code 39 預覽條碼（不含任何 RemoteViews 非法 View 標籤）
 */
function buildCode39PreviewBarsVectorXml(rawCode = '/DAD+123') {
  const encoded = `*${rawCode.trim().toUpperCase()}*`;
  const quietUnits = 6;
  const totalUnits = quietUnits * 2 + encoded.length * 15 + (encoded.length - 1);
  const height = 40;
  let cursorX = quietUnits;
  const barPaths = [];

  for (let c = 0; c < encoded.length; c++) {
    const pattern = PREVIEW_CODE39_MAP[encoded[c]];
    if (!pattern) continue;
    for (let p = 0; p < pattern.length; p++) {
      const units = pattern[p] === 'w' ? 3 : 1;
      if (p % 2 === 0) {
        barPaths.push(`M${cursorX},0h${units}v${height}h-${units}z`);
      }
      cursorX += units;
    }
    if (c < encoded.length - 1) {
      cursorX += 1;
    }
  }

  return `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="300dp"
    android:height="60dp"
    android:viewportWidth="${totalUnits}"
    android:viewportHeight="${height}">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M0,0h${totalUnits}v${height}h-${totalUnits}z" />
    <path
        android:fillColor="#000000"
        android:pathData="${barPaths.join('')}" />
</vector>`;
}

/**
 * Expo Config Plugin: 為 Android 原生平台自動注入桌面小工具 (Home Screen AppWidgets)
 * 包含：
 * 1. 2x2 極速發票與記帳小工具 (QuickActionsWidget)
 * 2. 3x2 今日生活看板雙分頁小工具 (MemoTodayWidget：待辦｜行程＋重要留言置頂)
 * 3. 3x2 學生上學小管家小工具 (StudentHubWidget：課表必帶、接送、留言、悠遊卡、記支出、一頁課表)
 * 4. 4x1 手機條碼載具快切小工具 (BarcodeWidget)
 * 5. 離開 App 回桌面 0 秒秒級自動強刷 (MainActivity.onPause Broadcast)
 * 6. 桌面小工具右上角 🔄 即時手動重新整理按鈕 (PendingIntent Broadcast)
 */
function withAndroidWidgets(config) {
  // 1. 修改 AndroidManifest.xml 註冊 Receiver 與自訂廣播 Action
  config = withAndroidManifest(config, async (config) => {
    const mainApplication = config.modResults.manifest.application[0];
    if (!mainApplication.receiver) {
      mainApplication.receiver = [];
    }

    const packageName = config.android?.package || 'com.mattyu.familyledger';

    const addActionToReceiver = (receiver, actionName) => {
      if (!receiver['intent-filter']) receiver['intent-filter'] = [];
      let filter = receiver['intent-filter'][0];
      if (!filter) {
        filter = { action: [] };
        receiver['intent-filter'].push(filter);
      }
      if (!filter.action) filter.action = [];
      const exists = filter.action.some((a) => a.$['android:name'] === actionName);
      if (!exists) {
        filter.action.push({ $: { 'android:name': actionName } });
      }
    };

    // 註冊 2x2 快捷按鈕小工具
    const quickActionsReceiverName = `${packageName}.QuickActionsWidgetProvider`;
    let quickReceiver = mainApplication.receiver.find(
      (r) => r.$['android:name'] === quickActionsReceiverName || r.$['android:name'] === '.QuickActionsWidgetProvider'
    );

    if (!quickReceiver) {
      quickReceiver = {
        $: {
          'android:name': '.QuickActionsWidgetProvider',
          'android:exported': 'true',
          'android:label': '甜心小管家 - 極速捷徑',
        },
        'intent-filter': [
          {
            action: [
              { $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' } },
              { $: { 'android:name': 'com.mattyu.familyledger.ACTION_UPDATE_WIDGETS' } },
            ],
          },
        ],
        'meta-data': [
          {
            $: {
              'android:name': 'android.appwidget.provider',
              'android:resource': '@xml/widget_quick_actions_info',
            },
          },
        ],
      };
      mainApplication.receiver.push(quickReceiver);
    } else {
      addActionToReceiver(quickReceiver, 'android.appwidget.action.APPWIDGET_UPDATE');
      addActionToReceiver(quickReceiver, 'com.mattyu.familyledger.ACTION_UPDATE_WIDGETS');
    }

    // 註冊 3x2 今日生活看板雙分頁小工具（📋 待辦｜📅 行程）
    const memoTodayReceiverName = `${packageName}.MemoTodayWidgetProvider`;
    let memoReceiver = mainApplication.receiver.find(
      (r) => r.$['android:name'] === memoTodayReceiverName || r.$['android:name'] === '.MemoTodayWidgetProvider'
    );

    if (!memoReceiver) {
      memoReceiver = {
        $: {
          'android:name': '.MemoTodayWidgetProvider',
          'android:exported': 'true',
          'android:label': '甜心小管家 - 今日生活看板',
        },
        'intent-filter': [
          {
            action: [
              { $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' } },
              { $: { 'android:name': 'com.mattyu.familyledger.ACTION_UPDATE_WIDGETS' } },
              { $: { 'android:name': 'com.mattyu.familyledger.ACTION_REFRESH_MEMO' } },
              { $: { 'android:name': 'com.mattyu.familyledger.ACTION_SWITCH_MEMO_TAB' } },
            ],
          },
        ],
        'meta-data': [
          {
            $: {
              'android:name': 'android.appwidget.provider',
              'android:resource': '@xml/widget_memo_today_info',
            },
          },
        ],
      };
      mainApplication.receiver.push(memoReceiver);
    } else {
      addActionToReceiver(memoReceiver, 'android.appwidget.action.APPWIDGET_UPDATE');
      addActionToReceiver(memoReceiver, 'com.mattyu.familyledger.ACTION_UPDATE_WIDGETS');
      addActionToReceiver(memoReceiver, 'com.mattyu.familyledger.ACTION_REFRESH_MEMO');
      addActionToReceiver(memoReceiver, 'com.mattyu.familyledger.ACTION_SWITCH_MEMO_TAB');
    }

    // 註冊 3x2 學生上學小管家小工具
    const studentHubReceiverName = `${packageName}.StudentHubWidgetProvider`;
    let studentReceiver = mainApplication.receiver.find(
      (r) => r.$['android:name'] === studentHubReceiverName || r.$['android:name'] === '.StudentHubWidgetProvider'
    );

    if (!studentReceiver) {
      studentReceiver = {
        $: {
          'android:name': '.StudentHubWidgetProvider',
          'android:exported': 'true',
          'android:label': '甜心小管家 - 學生上學小管家',
        },
        'intent-filter': [
          {
            action: [
              { $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' } },
              { $: { 'android:name': 'com.mattyu.familyledger.ACTION_UPDATE_WIDGETS' } },
              { $: { 'android:name': 'com.mattyu.familyledger.ACTION_REFRESH_STUDENT' } },
              { $: { 'android:name': 'com.mattyu.familyledger.ACTION_NEXT_STUDENT' } },
            ],
          },
        ],
        'meta-data': [
          {
            $: {
              'android:name': 'android.appwidget.provider',
              'android:resource': '@xml/widget_student_hub_info',
            },
          },
        ],
      };
      mainApplication.receiver.push(studentReceiver);
    } else {
      addActionToReceiver(studentReceiver, 'android.appwidget.action.APPWIDGET_UPDATE');
      addActionToReceiver(studentReceiver, 'com.mattyu.familyledger.ACTION_UPDATE_WIDGETS');
      addActionToReceiver(studentReceiver, 'com.mattyu.familyledger.ACTION_REFRESH_STUDENT');
      addActionToReceiver(studentReceiver, 'com.mattyu.familyledger.ACTION_NEXT_STUDENT');
    }

    // 註冊 4x1 手機條碼載具小工具
    const barcodeReceiverName = `${packageName}.BarcodeWidgetProvider`;
    let barcodeReceiver = mainApplication.receiver.find(
      (r) => r.$['android:name'] === barcodeReceiverName || r.$['android:name'] === '.BarcodeWidgetProvider'
    );

    if (!barcodeReceiver) {
      barcodeReceiver = {
        $: {
          'android:name': '.BarcodeWidgetProvider',
          'android:exported': 'true',
          'android:label': '甜心小管家 - 手機條碼載具',
        },
        'intent-filter': [
          {
            action: [
              { $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' } },
              { $: { 'android:name': 'com.mattyu.familyledger.ACTION_UPDATE_WIDGETS' } },
              { $: { 'android:name': 'com.mattyu.familyledger.ACTION_REFRESH_BARCODE' } },
              { $: { 'android:name': 'com.mattyu.familyledger.ACTION_TOGGLE_BARCODE' } },
            ],
          },
        ],
        'meta-data': [
          {
            $: {
              'android:name': 'android.appwidget.provider',
              'android:resource': '@xml/widget_barcode_info',
            },
          },
        ],
      };
      mainApplication.receiver.push(barcodeReceiver);
    } else {
      addActionToReceiver(barcodeReceiver, 'android.appwidget.action.APPWIDGET_UPDATE');
      addActionToReceiver(barcodeReceiver, 'com.mattyu.familyledger.ACTION_UPDATE_WIDGETS');
      addActionToReceiver(barcodeReceiver, 'com.mattyu.familyledger.ACTION_REFRESH_BARCODE');
      addActionToReceiver(barcodeReceiver, 'com.mattyu.familyledger.ACTION_TOGGLE_BARCODE');
    }

    return config;
  });

  // 2. 修改 MainActivity 注入 onPause 生命週期廣播（離開 App 回到桌面時即刻強制刷新小工具）
  config = withMainActivity(config, async (config) => {
    let contents = config.modResults.contents;
    const language = config.modResults.language;

    if (!contents.includes('ACTION_UPDATE_WIDGETS')) {
      const isKotlin = language === 'kt';
      const onPauseCode = isKotlin
        ? `
    private fun stampQuickActionIntent(intent: android.content.Intent): android.content.Intent {
        try {
            val action = intent.action
            val uri = intent.data
            if (android.content.Intent.ACTION_VIEW == action && uri != null) {
                val scheme = uri.scheme?.lowercase() ?: ""
                val host = uri.host?.lowercase() ?: ""
                val hasModeOrAction = uri.getQueryParameter("mode") != null || uri.getQueryParameter("action") != null
                if (scheme == "familyledger" && (host == "quick-action" || hasModeOrAction)) {
                    val builder = android.net.Uri.Builder()
                        .scheme(uri.scheme)
                        .authority(uri.authority)
                        .path(uri.path)
                    for (name in uri.queryParameterNames) {
                        if (name == "_wt") continue
                        for (value in uri.getQueryParameters(name)) {
                            builder.appendQueryParameter(name, value)
                        }
                    }
                    builder.appendQueryParameter("_wt", System.currentTimeMillis().toString())
                    val stamped = android.content.Intent(intent)
                    stamped.data = builder.build()
                    return stamped
                }
            }
        } catch (_: Exception) {}
        return intent
    }

    override fun onPause() {
        super.onPause()
        try {
            val intent = android.content.Intent("com.mattyu.familyledger.ACTION_UPDATE_WIDGETS")
            intent.setPackage(packageName)
            sendBroadcast(intent)
        } catch (e: Exception) {}
    }

    override fun onNewIntent(intent: android.content.Intent) {
        val stampedIntent = stampQuickActionIntent(intent)
        setIntent(stampedIntent)
        super.onNewIntent(stampedIntent)
    }
`
        : `
    private android.content.Intent stampQuickActionIntent(android.content.Intent intent) {
        try {
            if (intent == null) return intent;
            String action = intent.getAction();
            android.net.Uri uri = intent.getData();
            if (android.content.Intent.ACTION_VIEW.equals(action) && uri != null) {
                String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(java.util.Locale.ROOT) : "";
                String host = uri.getHost() != null ? uri.getHost().toLowerCase(java.util.Locale.ROOT) : "";
                boolean hasModeOrAction = uri.getQueryParameter("mode") != null || uri.getQueryParameter("action") != null;
                if ("familyledger".equals(scheme) && ("quick-action".equals(host) || hasModeOrAction)) {
                    android.net.Uri.Builder builder = new android.net.Uri.Builder()
                        .scheme(uri.getScheme())
                        .authority(uri.getAuthority())
                        .path(uri.getPath());
                    for (String name : uri.getQueryParameterNames()) {
                        if ("_wt".equals(name)) continue;
                        for (String value : uri.getQueryParameters(name)) {
                            builder.appendQueryParameter(name, value);
                        }
                    }
                    builder.appendQueryParameter("_wt", String.valueOf(System.currentTimeMillis()));
                    android.content.Intent stamped = new android.content.Intent(intent);
                    stamped.setData(builder.build());
                    return stamped;
                }
            }
        } catch (Exception ignored) {}
        return intent;
    }

    @Override
    protected void onPause() {
        super.onPause();
        try {
            android.content.Intent intent = new android.content.Intent("com.mattyu.familyledger.ACTION_UPDATE_WIDGETS");
            intent.setPackage(getPackageName());
            sendBroadcast(intent);
        } catch (Exception ignored) {}
    }

    @Override
    public void onNewIntent(android.content.Intent intent) {
        android.content.Intent stampedIntent = stampQuickActionIntent(intent);
        setIntent(stampedIntent);
        super.onNewIntent(stampedIntent);
    }
`;
      const lastBraceIndex = contents.lastIndexOf('}');
      if (lastBraceIndex !== -1) {
        contents = contents.slice(0, lastBraceIndex) + onPauseCode + '\n' + contents.slice(lastBraceIndex);
      }
      config.modResults.contents = contents;
    }
    return config;
  });

  // 2. 注入 Java 原始碼與 XML 資源檔 (Dangerous Mod)
  config = withDangerousMod(config, [
    'android',
    async (config) => {
      const projectRoot = config.modRequest.projectRoot;
      const androidResDir = path.join(projectRoot, 'android', 'app', 'src', 'main', 'res');
      const packageName = config.android?.package || 'com.mattyu.familyledger';
      const packagePath = packageName.replace(/\./g, '/');
      const androidJavaDir = path.join(projectRoot, 'android', 'app', 'src', 'main', 'java', packagePath);

      // 若尚未 prebuild (android 目錄不存在)，則先行略過，等待 prebuild 或 EAS Build 執行
      if (!fs.existsSync(path.join(projectRoot, 'android'))) {
        return config;
      }

      // 建立所需目錄
      const layoutDir = path.join(androidResDir, 'layout');
      const xmlDir = path.join(androidResDir, 'xml');
      const valuesDir = path.join(androidResDir, 'values');
      const drawableDir = path.join(androidResDir, 'drawable');

      [layoutDir, xmlDir, valuesDir, drawableDir, androidJavaDir].forEach((dir) => {
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
      });

      // 2.1 注入圓角背景 drawable
      const bgCardXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android">
    <solid android:color="#1E293B" />
    <corners android:radius="16dp" />
    <stroke android:width="1dp" android:color="#334155" />
</shape>`;
      fs.writeFileSync(path.join(drawableDir, 'widget_card_bg.xml'), bgCardXml, 'utf8');

      const bgBtnXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android">
    <solid android:color="#0F172A" />
    <corners android:radius="10dp" />
    <stroke android:width="1dp" android:color="#475569" />
</shape>`;
      fs.writeFileSync(path.join(drawableDir, 'widget_btn_bg.xml'), bgBtnXml, 'utf8');

      const bgBarcodeXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android">
    <solid android:color="#FFFFFF" />
    <corners android:radius="16dp" />
    <stroke android:width="1dp" android:color="#E2E8F0" />
</shape>`;
      fs.writeFileSync(path.join(drawableDir, 'widget_barcode_bg.xml'), bgBarcodeXml, 'utf8');
      fs.writeFileSync(
        path.join(drawableDir, 'widget_barcode_preview_bars.xml'),
        buildCode39PreviewBarsVectorXml('/DAD+123'),
        'utf8'
      );

      const pillSharedXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android">
    <solid android:color="#FEF3C7" />
    <corners android:radius="999dp" />
    <stroke android:width="1dp" android:color="#F59E0B" />
</shape>`;
      fs.writeFileSync(path.join(drawableDir, 'widget_barcode_pill_shared.xml'), pillSharedXml, 'utf8');

      const pillPersonalXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android">
    <solid android:color="#E0F2FE" />
    <corners android:radius="999dp" />
    <stroke android:width="1dp" android:color="#38BDF8" />
</shape>`;
      fs.writeFileSync(path.join(drawableDir, 'widget_barcode_pill_personal.xml'), pillPersonalXml, 'utf8');

      const switchBgXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android">
    <solid android:color="#F1F5F9" />
    <corners android:radius="999dp" />
    <stroke android:width="1dp" android:color="#CBD5E1" />
</shape>`;
      fs.writeFileSync(path.join(drawableDir, 'widget_barcode_switch_bg.xml'), switchBgXml, 'utf8');

      const tabActiveBgXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android">
    <solid android:color="#E11D48" />
    <corners android:radius="8dp" />
</shape>`;
      fs.writeFileSync(path.join(drawableDir, 'widget_tab_active_bg.xml'), tabActiveBgXml, 'utf8');

      const tabInactiveBgXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android">
    <solid android:color="#1E293B" />
    <corners android:radius="8dp" />
    <stroke android:width="1dp" android:color="#334155" />
</shape>`;
      fs.writeFileSync(path.join(drawableDir, 'widget_tab_inactive_bg.xml'), tabInactiveBgXml, 'utf8');

      const studentPillLowBgXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android">
    <solid android:color="#7C2D12" />
    <corners android:radius="8dp" />
    <stroke android:width="1dp" android:color="#F97316" />
</shape>`;
      fs.writeFileSync(path.join(drawableDir, 'widget_student_pill_low_bg.xml'), studentPillLowBgXml, 'utf8');

      // 2.1.1 複製切除留白之 3D 黏土小工具專屬圖片至 Android 原生 drawable 目錄
      // 注意：使用 widget_icon_* 專屬命名，徹底避免與系統桌面捷徑 (shortcut_*) 發生資源名稱衝突 (Name Shadowing)
      const widgetsSourceDir = path.join(projectRoot, 'assets', 'widgets');
      const widgetImages = [
        'widget_icon_expense.png',
        'widget_icon_scan.png',
        'widget_icon_income.png',
        'widget_icon_memo.png',
      ];
      widgetImages.forEach((imgFile) => {
        const srcPath = path.join(widgetsSourceDir, imgFile);
        const destPath = path.join(drawableDir, imgFile);
        if (fs.existsSync(srcPath)) {
          fs.copyFileSync(srcPath, destPath);
        }
      });

      // 同步清理 drawable 目錄可能殘留之 shortcut_*.png，確保 expo-quick-actions 能正確 Fallback 回 mipmap 自適應全尺寸大圖標
      ['shortcut_expense.png', 'shortcut_scan.png', 'shortcut_income.png', 'shortcut_memo.png'].forEach((oldFile) => {
        const oldPath = path.join(drawableDir, oldFile);
        if (fs.existsSync(oldPath)) {
          try { fs.unlinkSync(oldPath); } catch (e) {}
        }
      });

      // 2.2 注入 2x2 快捷按鈕小工具佈局 (widget_quick_actions.xml，採用 40dp 滿版去留白 3D 立體圖標 + 向上微調緊湊底部文字避免截字)
      const quickActionsLayoutXml = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:background="@drawable/widget_card_bg"
    android:padding="8dp">

    <TextView
        android:id="@+id/quick_widget_badge"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:text="甜心小管家 💖"
        android:textColor="#F8FAFC"
        android:textSize="12sp"
        android:textStyle="bold"
        android:singleLine="true"
        android:ellipsize="end"
        android:layout_marginBottom="4dp" />

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        android:orientation="horizontal"
        android:layout_marginBottom="3dp">

        <LinearLayout
            android:id="@+id/btn_expense"
            android:layout_width="0dp"
            android:layout_height="match_parent"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:orientation="vertical"
            android:gravity="center"
            android:paddingTop="2dp"
            android:paddingBottom="2dp"
            android:layout_marginEnd="2.5dp">
            <ImageView
                android:layout_width="40dp"
                android:layout_height="40dp"
                android:src="@drawable/widget_icon_expense"
                android:scaleType="fitCenter"
                android:contentDescription="記支出" />
            <TextView
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:layout_marginTop="1dp"
                android:text="記支出"
                android:textColor="#F1F5F9"
                android:textSize="10sp"
                android:textStyle="bold"
                android:includeFontPadding="false"
                android:singleLine="true"
                android:ellipsize="end" />
        </LinearLayout>

        <LinearLayout
            android:id="@+id/btn_scan"
            android:layout_width="0dp"
            android:layout_height="match_parent"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:orientation="vertical"
            android:gravity="center"
            android:paddingTop="2dp"
            android:paddingBottom="2dp"
            android:layout_marginStart="2.5dp">
            <ImageView
                android:layout_width="40dp"
                android:layout_height="40dp"
                android:src="@drawable/widget_icon_scan"
                android:scaleType="fitCenter"
                android:contentDescription="掃發票" />
            <TextView
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:layout_marginTop="1dp"
                android:text="掃發票"
                android:textColor="#F1F5F9"
                android:textSize="10sp"
                android:textStyle="bold"
                android:includeFontPadding="false"
                android:singleLine="true"
                android:ellipsize="end" />
        </LinearLayout>
    </LinearLayout>

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        android:orientation="horizontal">

        <LinearLayout
            android:id="@+id/btn_income"
            android:layout_width="0dp"
            android:layout_height="match_parent"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:orientation="vertical"
            android:gravity="center"
            android:paddingTop="2dp"
            android:paddingBottom="2dp"
            android:layout_marginEnd="2.5dp">
            <ImageView
                android:layout_width="40dp"
                android:layout_height="40dp"
                android:src="@drawable/widget_icon_income"
                android:scaleType="fitCenter"
                android:contentDescription="記收入" />
            <TextView
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:layout_marginTop="1dp"
                android:text="記收入"
                android:textColor="#F1F5F9"
                android:textSize="10sp"
                android:textStyle="bold"
                android:includeFontPadding="false"
                android:singleLine="true"
                android:ellipsize="end" />
        </LinearLayout>

        <LinearLayout
            android:id="@+id/btn_memo"
            android:layout_width="0dp"
            android:layout_height="match_parent"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:orientation="vertical"
            android:gravity="center"
            android:paddingTop="2dp"
            android:paddingBottom="2dp"
            android:layout_marginStart="2.5dp">
            <ImageView
                android:layout_width="40dp"
                android:layout_height="40dp"
                android:src="@drawable/widget_icon_memo"
                android:scaleType="fitCenter"
                android:contentDescription="隨手記" />
            <TextView
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:layout_marginTop="1dp"
                android:text="隨手記"
                android:textColor="#F1F5F9"
                android:textSize="10sp"
                android:textStyle="bold"
                android:includeFontPadding="false"
                android:singleLine="true"
                android:ellipsize="end" />
        </LinearLayout>
    </LinearLayout>
</LinearLayout>`;
      fs.writeFileSync(path.join(layoutDir, 'widget_quick_actions.xml'), quickActionsLayoutXml, 'utf8');

      // 2.3 注入 4x2 今日待辦小工具佈局 (widget_memo_today.xml，支援 4 條待辦事項)
      const memoTodayLayoutXml = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:background="@drawable/widget_card_bg"
    android:padding="9dp">

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:gravity="center_vertical"
        android:layout_marginBottom="4dp">
        <TextView
            android:id="@+id/tab_memo_todo"
            android:layout_width="wrap_content"
            android:layout_height="22dp"
            android:background="@drawable/widget_tab_active_bg"
            android:gravity="center"
            android:paddingLeft="7dp"
            android:paddingRight="7dp"
            android:text="📋 待辦"
            android:textColor="#FFFFFF"
            android:textSize="10.5sp"
            android:textStyle="bold"
            android:singleLine="true" />
        <TextView
            android:id="@+id/tab_memo_schedule"
            android:layout_width="wrap_content"
            android:layout_height="22dp"
            android:layout_marginStart="4dp"
            android:background="@drawable/widget_tab_inactive_bg"
            android:gravity="center"
            android:paddingLeft="7dp"
            android:paddingRight="7dp"
            android:text="📅 行程"
            android:textColor="#CBD5E1"
            android:textSize="10.5sp"
            android:textStyle="bold"
            android:singleLine="true" />
        <TextView
            android:id="@+id/memo_widget_badge"
            android:layout_width="0dp"
            android:layout_height="wrap_content"
            android:layout_weight="1"
            android:gravity="end"
            android:layout_marginStart="6dp"
            android:text="甜心小管家 💖"
            android:textColor="#94A3B8"
            android:textSize="10sp"
            android:singleLine="true"
            android:ellipsize="end" />
        <TextView
            android:id="@+id/btn_memo_refresh"
            android:layout_width="24dp"
            android:layout_height="22dp"
            android:gravity="center"
            android:text="🔄"
            android:textSize="11sp"
            android:layout_marginStart="3dp"
            android:padding="1dp" />
    </LinearLayout>

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        android:orientation="vertical"
        android:gravity="center_vertical">

        <LinearLayout
            android:id="@+id/memo_row_1"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="horizontal"
            android:gravity="center_vertical"
            android:layout_marginBottom="2.5dp">
            <TextView
                android:id="@+id/memo_item_1"
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:text="⭕ 今日尚無待辦事項"
                android:textColor="#E2E8F0"
                android:textSize="11sp"
                android:singleLine="true"
                android:ellipsize="end" />
            <TextView
                android:id="@+id/memo_badge_1"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:textColor="#F87171"
                android:textSize="10sp"
                android:textStyle="bold"
                android:layout_marginStart="6dp" />
        </LinearLayout>

        <LinearLayout
            android:id="@+id/memo_row_2"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="horizontal"
            android:gravity="center_vertical"
            android:layout_marginBottom="2.5dp"
            android:visibility="gone">
            <TextView
                android:id="@+id/memo_item_2"
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:text=""
                android:textColor="#CBD5E1"
                android:textSize="11sp"
                android:singleLine="true"
                android:ellipsize="end" />
            <TextView
                android:id="@+id/memo_badge_2"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:textColor="#F87171"
                android:textSize="10sp"
                android:textStyle="bold"
                android:layout_marginStart="6dp" />
        </LinearLayout>

        <LinearLayout
            android:id="@+id/memo_row_3"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="horizontal"
            android:gravity="center_vertical"
            android:layout_marginBottom="2.5dp"
            android:visibility="gone">
            <TextView
                android:id="@+id/memo_item_3"
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:text=""
                android:textColor="#CBD5E1"
                android:textSize="11sp"
                android:singleLine="true"
                android:ellipsize="end" />
            <TextView
                android:id="@+id/memo_badge_3"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:textColor="#F87171"
                android:textSize="10sp"
                android:textStyle="bold"
                android:layout_marginStart="6dp" />
        </LinearLayout>

        <LinearLayout
            android:id="@+id/memo_row_4"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="horizontal"
            android:gravity="center_vertical"
            android:visibility="gone">
            <TextView
                android:id="@+id/memo_item_4"
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:text=""
                android:textColor="#CBD5E1"
                android:textSize="11sp"
                android:singleLine="true"
                android:ellipsize="end" />
            <TextView
                android:id="@+id/memo_badge_4"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:textColor="#F87171"
                android:textSize="10sp"
                android:textStyle="bold"
                android:layout_marginStart="6dp" />
        </LinearLayout>
    </LinearLayout>

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:layout_marginTop="5dp">

        <TextView
            android:id="@+id/btn_memo_add_expense"
            android:layout_width="0dp"
            android:layout_height="26dp"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:gravity="center"
            android:text="💸 記支出"
            android:textColor="#F8FAFC"
            android:textSize="11sp"
            android:layout_marginEnd="4dp" />

        <TextView
            android:id="@+id/btn_memo_scan"
            android:layout_width="0dp"
            android:layout_height="26dp"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:gravity="center"
            android:text="📷 掃發票"
            android:textColor="#F8FAFC"
            android:textSize="11sp"
            android:layout_marginEnd="4dp" />

        <TextView
            android:id="@+id/btn_memo_view_all"
            android:layout_width="0dp"
            android:layout_height="26dp"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:gravity="center"
            android:text="📝 加待辦"
            android:textColor="#F8FAFC"
            android:textSize="11sp" />
    </LinearLayout>
</LinearLayout>`;
      fs.writeFileSync(path.join(layoutDir, 'widget_memo_today.xml'), memoTodayLayoutXml, 'utf8');

      // 2.3.1 注入 4x2 今日待辦小工具預覽版面 (widget_memo_today_preview.xml，供 Android 12+ 啟動器 Widget Picker 展示 4 條待辦)
      const memoTodayPreviewLayoutXml = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:background="@drawable/widget_card_bg"
    android:padding="9dp">

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:gravity="center_vertical"
        android:layout_marginBottom="4dp">
        <TextView
            android:layout_width="wrap_content"
            android:layout_height="22dp"
            android:background="@drawable/widget_tab_active_bg"
            android:gravity="center"
            android:paddingLeft="7dp"
            android:paddingRight="7dp"
            android:text="📋 待辦"
            android:textColor="#FFFFFF"
            android:textSize="10.5sp"
            android:textStyle="bold"
            android:singleLine="true" />
        <TextView
            android:layout_width="wrap_content"
            android:layout_height="22dp"
            android:layout_marginStart="4dp"
            android:background="@drawable/widget_tab_inactive_bg"
            android:gravity="center"
            android:paddingLeft="7dp"
            android:paddingRight="7dp"
            android:text="📅 行程"
            android:textColor="#CBD5E1"
            android:textSize="10.5sp"
            android:textStyle="bold"
            android:singleLine="true" />
        <TextView
            android:layout_width="0dp"
            android:layout_height="wrap_content"
            android:layout_weight="1"
            android:gravity="end"
            android:layout_marginStart="6dp"
            android:text="甜心小管家 💖"
            android:textColor="#94A3B8"
            android:textSize="10sp"
            android:singleLine="true"
            android:ellipsize="end" />
        <TextView
            android:layout_width="24dp"
            android:layout_height="22dp"
            android:gravity="center"
            android:text="🔄"
            android:textSize="11sp"
            android:layout_marginStart="3dp"
            android:padding="1dp" />
    </LinearLayout>

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        android:orientation="vertical"
        android:gravity="center_vertical">

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="horizontal"
            android:gravity="center_vertical"
            android:layout_marginBottom="2.5dp">
            <TextView
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:text="⚠️ 【採買清單】買小夜燈"
                android:textColor="#E2E8F0"
                android:textSize="11sp"
                android:singleLine="true"
                android:ellipsize="end" />
            <TextView
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="已逾期"
                android:textColor="#F87171"
                android:textSize="10sp"
                android:textStyle="bold"
                android:layout_marginStart="6dp" />
        </LinearLayout>

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="horizontal"
            android:gravity="center_vertical"
            android:layout_marginBottom="2.5dp">
            <TextView
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:text="⚠️ 買全脂鮮奶"
                android:textColor="#E2E8F0"
                android:textSize="11sp"
                android:singleLine="true"
                android:ellipsize="end" />
            <TextView
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="已逾期"
                android:textColor="#F87171"
                android:textSize="10sp"
                android:textStyle="bold"
                android:layout_marginStart="6dp" />
        </LinearLayout>

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="horizontal"
            android:gravity="center_vertical"
            android:layout_marginBottom="2.5dp">
            <TextView
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:text="⭕ 初一、十五吃素"
                android:textColor="#E2E8F0"
                android:textSize="11sp"
                android:singleLine="true"
                android:ellipsize="end" />
            <TextView
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="11-09"
                android:textColor="#94A3B8"
                android:textSize="10sp"
                android:textStyle="bold"
                android:layout_marginStart="6dp" />
        </LinearLayout>

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="horizontal"
            android:gravity="center_vertical">
            <TextView
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:text="⭕ 週末全家大掃除"
                android:textColor="#E2E8F0"
                android:textSize="11sp"
                android:singleLine="true"
                android:ellipsize="end" />
            <TextView
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="11-15"
                android:textColor="#94A3B8"
                android:textSize="10sp"
                android:textStyle="bold"
                android:layout_marginStart="6dp" />
        </LinearLayout>
    </LinearLayout>

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:layout_marginTop="5dp">

        <TextView
            android:layout_width="0dp"
            android:layout_height="26dp"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:gravity="center"
            android:text="💸 記支出"
            android:textColor="#F8FAFC"
            android:textSize="11sp"
            android:layout_marginEnd="4dp" />

        <TextView
            android:layout_width="0dp"
            android:layout_height="26dp"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:gravity="center"
            android:text="📷 掃發票"
            android:textColor="#F8FAFC"
            android:textSize="11sp"
            android:layout_marginEnd="4dp" />

        <TextView
            android:layout_width="0dp"
            android:layout_height="26dp"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:gravity="center"
            android:text="📝 加待辦"
            android:textColor="#F8FAFC"
            android:textSize="11sp" />
    </LinearLayout>
</LinearLayout>`;
      fs.writeFileSync(path.join(layoutDir, 'widget_memo_today_preview.xml'), memoTodayPreviewLayoutXml, 'utf8');

      // 2.3.1 注入 4x1 手機條碼載具小工具佈局與預覽（黃金比例條碼 ＋ 底部個人/共用色標、號碼與免開 App 切換鈕）
      const barcodeLayoutXml = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/widget_barcode_root"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:background="@drawable/widget_barcode_bg"
    android:paddingLeft="18dp"
    android:paddingRight="18dp"
    android:paddingTop="5dp"
    android:paddingBottom="4dp">

    <ImageView
        android:id="@+id/barcode_image"
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        android:layout_marginLeft="6dp"
        android:layout_marginRight="6dp"
        android:layout_marginBottom="2dp"
        android:scaleType="fitXY"
        android:contentDescription="手機條碼載具" />

    <LinearLayout
        android:id="@+id/barcode_footer_row"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:gravity="center_vertical">

        <LinearLayout
            android:layout_width="0dp"
            android:layout_height="wrap_content"
            android:layout_weight="1"
            android:orientation="horizontal"
            android:gravity="center">

            <TextView
                android:id="@+id/barcode_mode_badge"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:background="@drawable/widget_barcode_pill_shared"
                android:paddingLeft="6dp"
                android:paddingRight="6dp"
                android:paddingTop="1dp"
                android:paddingBottom="1dp"
                android:text="全家共用"
                android:textColor="#92400E"
                android:textSize="9.5dp"
                android:textStyle="bold"
                android:includeFontPadding="false"
                android:singleLine="true"
                android:ellipsize="end"
                android:maxWidth="112dp" />

            <TextView
                android:id="@+id/barcode_code_text"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:layout_marginStart="8dp"
                android:text="/ABC+123"
                android:textColor="#0F172A"
                android:textSize="11dp"
                android:textStyle="bold"
                android:fontFamily="monospace"
                android:letterSpacing="0.08"
                android:includeFontPadding="false"
                android:singleLine="true" />
        </LinearLayout>

        <TextView
            android:id="@+id/btn_barcode_switch"
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:layout_marginStart="6dp"
            android:background="@drawable/widget_barcode_switch_bg"
            android:paddingLeft="7dp"
            android:paddingRight="7dp"
            android:paddingTop="1dp"
            android:paddingBottom="1dp"
            android:text="⇄ 切換"
            android:textColor="#334155"
            android:textSize="9.5dp"
            android:textStyle="bold"
            android:includeFontPadding="false"
            android:singleLine="true"
            android:visibility="gone" />
    </LinearLayout>

    <TextView
        android:id="@+id/barcode_empty_text"
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        android:text="📱 尚未設定手機條碼，點擊前往設定"
        android:textColor="#64748B"
        android:textSize="12dp"
        android:textStyle="bold"
        android:gravity="center"
        android:visibility="gone" />
</LinearLayout>`;
      fs.writeFileSync(path.join(layoutDir, 'widget_barcode.xml'), barcodeLayoutXml, 'utf8');

      const barcodePreviewLayoutXml = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:background="@drawable/widget_barcode_bg"
    android:paddingLeft="18dp"
    android:paddingRight="18dp"
    android:paddingTop="5dp"
    android:paddingBottom="4dp">

    <ImageView
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        android:layout_marginLeft="6dp"
        android:layout_marginRight="6dp"
        android:layout_marginBottom="2dp"
        android:src="@drawable/widget_barcode_preview_bars"
        android:scaleType="fitXY"
        android:contentDescription="手機條碼載具預覽" />

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:gravity="center_vertical">

        <LinearLayout
            android:layout_width="0dp"
            android:layout_height="wrap_content"
            android:layout_weight="1"
            android:orientation="horizontal"
            android:gravity="center">

            <TextView
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:background="@drawable/widget_barcode_pill_shared"
                android:paddingLeft="6dp"
                android:paddingRight="6dp"
                android:paddingTop="1dp"
                android:paddingBottom="1dp"
                android:text="智爸共用"
                android:textColor="#92400E"
                android:textSize="9.5dp"
                android:textStyle="bold"
                android:includeFontPadding="false"
                android:singleLine="true" />

            <TextView
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:layout_marginStart="8dp"
                android:text="/DAD+123"
                android:textColor="#0F172A"
                android:textSize="11dp"
                android:textStyle="bold"
                android:fontFamily="monospace"
                android:letterSpacing="0.08"
                android:includeFontPadding="false"
                android:singleLine="true" />
        </LinearLayout>

        <TextView
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:layout_marginStart="6dp"
            android:background="@drawable/widget_barcode_switch_bg"
            android:paddingLeft="7dp"
            android:paddingRight="7dp"
            android:paddingTop="1dp"
            android:paddingBottom="1dp"
            android:text="⇄ 切換"
            android:textColor="#334155"
            android:textSize="9.5dp"
            android:textStyle="bold"
            android:includeFontPadding="false"
            android:singleLine="true" />
    </LinearLayout>
</LinearLayout>`;
      fs.writeFileSync(path.join(layoutDir, 'widget_barcode_preview.xml'), barcodePreviewLayoutXml, 'utf8');

      // 2.4 注入 Widget Info 元資料 XML (支援 Android 12+ previewLayout 原生向量預覽與 targetCell 標準格數鎖定)
      const quickActionsInfoXml = `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:targetCellWidth="2"
    android:targetCellHeight="2"
    android:minWidth="110dp"
    android:minHeight="110dp"
    android:minResizeWidth="110dp"
    android:minResizeHeight="110dp"
    android:maxResizeWidth="320dp"
    android:maxResizeHeight="320dp"
    android:updatePeriodMillis="86400000"
    android:initialLayout="@layout/widget_quick_actions"
    android:previewLayout="@layout/widget_quick_actions"
    android:resizeMode="horizontal|vertical"
    android:widgetCategory="home_screen"
    android:description="@string/widget_quick_actions_desc" />`;
      fs.writeFileSync(path.join(xmlDir, 'widget_quick_actions_info.xml'), quickActionsInfoXml, 'utf8');

      const memoTodayInfoXml = `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:targetCellWidth="3"
    android:targetCellHeight="2"
    android:minWidth="180dp"
    android:minHeight="110dp"
    android:minResizeWidth="180dp"
    android:minResizeHeight="110dp"
    android:maxResizeWidth="500dp"
    android:maxResizeHeight="400dp"
    android:updatePeriodMillis="1800000"
    android:initialLayout="@layout/widget_memo_today"
    android:previewLayout="@layout/widget_memo_today_preview"
    android:resizeMode="horizontal|vertical"
    android:widgetCategory="home_screen"
    android:description="@string/widget_memo_today_desc" />`;
      fs.writeFileSync(path.join(xmlDir, 'widget_memo_today_info.xml'), memoTodayInfoXml, 'utf8');

      // 2.3.2 注入 3x2 學生上學小管家小工具佈局與預覽 (widget_student_hub.xml & preview)
      const studentHubLayoutXml = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:background="@drawable/widget_card_bg"
    android:padding="9dp">

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:gravity="center_vertical"
        android:layout_marginBottom="4dp">
        <TextView
            android:id="@+id/student_widget_header"
            android:layout_width="0dp"
            android:layout_height="22dp"
            android:layout_weight="1"
            android:gravity="center_vertical"
            android:text="🎒 今日上學小管家"
            android:textColor="#F8FAFC"
            android:textSize="12sp"
            android:textStyle="bold"
            android:singleLine="true"
            android:ellipsize="end" />
        <TextView
            android:id="@+id/btn_student_switch"
            android:layout_width="wrap_content"
            android:layout_height="20dp"
            android:background="@drawable/widget_tab_inactive_bg"
            android:gravity="center"
            android:paddingLeft="6dp"
            android:paddingRight="6dp"
            android:text="⇄ 換人"
            android:textColor="#CBD5E1"
            android:textSize="9.5sp"
            android:singleLine="true"
            android:visibility="gone" />
        <TextView
            android:id="@+id/btn_student_refresh"
            android:layout_width="24dp"
            android:layout_height="22dp"
            android:gravity="center"
            android:text="🔄"
            android:textSize="11sp"
            android:layout_marginStart="3dp"
            android:padding="1dp" />
    </LinearLayout>

    <LinearLayout
        android:id="@+id/student_body_container"
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        android:orientation="vertical"
        android:gravity="center_vertical">

        <TextView
            android:id="@+id/student_line_1"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:text="👕 穿體育服 · 帶直笛"
            android:textColor="#F8FAFC"
            android:textSize="11sp"
            android:singleLine="true"
            android:ellipsize="end"
            android:layout_marginBottom="3dp" />

        <TextView
            android:id="@+id/student_line_2"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:text="⏰ 16:00放學 · 無課後排程"
            android:textColor="#E2E8F0"
            android:textSize="11sp"
            android:singleLine="true"
            android:ellipsize="end"
            android:layout_marginBottom="3dp" />

        <TextView
            android:id="@+id/student_line_3"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:text="✨ 目前無特別交代事項"
            android:textColor="#FDE68A"
            android:textSize="11sp"
            android:singleLine="true"
            android:ellipsize="end" />
    </LinearLayout>

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:layout_marginTop="5dp">

        <TextView
            android:id="@+id/btn_student_transit"
            android:layout_width="0dp"
            android:layout_height="26dp"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:gravity="center"
            android:text="🚌 悠遊卡"
            android:textColor="#7DD3FC"
            android:textSize="10.5sp"
            android:singleLine="true"
            android:layout_marginEnd="4dp" />

        <TextView
            android:id="@+id/btn_student_expense"
            android:layout_width="0dp"
            android:layout_height="26dp"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:gravity="center"
            android:text="💸 記支出"
            android:textColor="#F8FAFC"
            android:textSize="10.5sp"
            android:singleLine="true"
            android:layout_marginEnd="4dp" />

        <TextView
            android:id="@+id/btn_student_poster"
            android:layout_width="0dp"
            android:layout_height="26dp"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:gravity="center"
            android:text="📅 一頁課表"
            android:textColor="#5EEAD4"
            android:textSize="10.5sp"
            android:singleLine="true" />
    </LinearLayout>
</LinearLayout>`;
      fs.writeFileSync(path.join(layoutDir, 'widget_student_hub.xml'), studentHubLayoutXml, 'utf8');

      const studentHubPreviewLayoutXml = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:background="@drawable/widget_card_bg"
    android:padding="9dp">

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:gravity="center_vertical"
        android:layout_marginBottom="4dp">
        <TextView
            android:layout_width="0dp"
            android:layout_height="22dp"
            android:layout_weight="1"
            android:gravity="center_vertical"
            android:text="🎒 豆豆 · 今日上學"
            android:textColor="#F8FAFC"
            android:textSize="12sp"
            android:textStyle="bold"
            android:singleLine="true" />
        <TextView
            android:layout_width="wrap_content"
            android:layout_height="20dp"
            android:background="@drawable/widget_tab_inactive_bg"
            android:gravity="center"
            android:paddingLeft="6dp"
            android:paddingRight="6dp"
            android:text="⇄ 換人"
            android:textColor="#CBD5E1"
            android:textSize="9.5sp"
            android:singleLine="true" />
        <TextView
            android:layout_width="24dp"
            android:layout_height="22dp"
            android:gravity="center"
            android:text="🔄"
            android:textSize="11sp"
            android:layout_marginStart="3dp" />
    </LinearLayout>

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        android:orientation="vertical"
        android:gravity="center_vertical">

        <TextView
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:text="👕 穿體育服 · 帶直笛、水壺"
            android:textColor="#F8FAFC"
            android:textSize="11sp"
            android:singleLine="true"
            android:layout_marginBottom="3dp" />

        <TextView
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:text="⏰ 16:00放學 · 17:30英文班｜媽媽接"
            android:textColor="#E2E8F0"
            android:textSize="11sp"
            android:singleLine="true"
            android:layout_marginBottom="3dp" />

        <TextView
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:text="📢 媽媽：放學直接去阿嬤家"
            android:textColor="#FDE68A"
            android:textSize="11sp"
            android:singleLine="true" />
    </LinearLayout>

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:layout_marginTop="5dp">

        <TextView
            android:layout_width="0dp"
            android:layout_height="26dp"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:gravity="center"
            android:text="🚌 $245"
            android:textColor="#7DD3FC"
            android:textSize="10.5sp"
            android:singleLine="true"
            android:layout_marginEnd="4dp" />

        <TextView
            android:layout_width="0dp"
            android:layout_height="26dp"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:gravity="center"
            android:text="💸 記支出"
            android:textColor="#F8FAFC"
            android:textSize="10.5sp"
            android:singleLine="true"
            android:layout_marginEnd="4dp" />

        <TextView
            android:layout_width="0dp"
            android:layout_height="26dp"
            android:layout_weight="1"
            android:background="@drawable/widget_btn_bg"
            android:gravity="center"
            android:text="📅 一頁課表"
            android:textColor="#5EEAD4"
            android:textSize="10.5sp"
            android:singleLine="true" />
    </LinearLayout>
</LinearLayout>`;
      fs.writeFileSync(path.join(layoutDir, 'widget_student_hub_preview.xml'), studentHubPreviewLayoutXml, 'utf8');

      const studentHubInfoXml = `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:targetCellWidth="3"
    android:targetCellHeight="2"
    android:minWidth="180dp"
    android:minHeight="110dp"
    android:minResizeWidth="180dp"
    android:minResizeHeight="110dp"
    android:maxResizeWidth="500dp"
    android:maxResizeHeight="400dp"
    android:updatePeriodMillis="1800000"
    android:initialLayout="@layout/widget_student_hub"
    android:previewLayout="@layout/widget_student_hub_preview"
    android:resizeMode="horizontal|vertical"
    android:widgetCategory="home_screen"
    android:description="@string/widget_student_hub_desc" />`;
      fs.writeFileSync(path.join(xmlDir, 'widget_student_hub_info.xml'), studentHubInfoXml, 'utf8');

      const barcodeInfoXml = `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:targetCellWidth="4"
    android:targetCellHeight="1"
    android:minWidth="250dp"
    android:minHeight="40dp"
    android:minResizeWidth="180dp"
    android:minResizeHeight="40dp"
    android:maxResizeWidth="500dp"
    android:maxResizeHeight="220dp"
    android:updatePeriodMillis="1800000"
    android:initialLayout="@layout/widget_barcode"
    android:previewLayout="@layout/widget_barcode_preview"
    android:resizeMode="horizontal|vertical"
    android:widgetCategory="home_screen"
    android:description="@string/widget_barcode_desc" />`;
      fs.writeFileSync(path.join(xmlDir, 'widget_barcode_info.xml'), barcodeInfoXml, 'utf8');

      // 2.5 注入 strings.xml 描述文字
      const stringsPath = path.join(valuesDir, 'strings.xml');
      let stringsXml = fs.existsSync(stringsPath)
        ? fs.readFileSync(stringsPath, 'utf8')
        : '<resources></resources>';

      if (!stringsXml.includes('widget_quick_actions_desc')) {
        stringsXml = stringsXml.replace(
          '</resources>',
          '    <string name="widget_quick_actions_desc">甜心小管家極速捷徑：桌面 1 鍵啟動記支出、掃發票、記收入與隨手筆記。</string>\n    <string name="widget_memo_today_desc">甜心小管家生活看板：雙分頁秒切「待辦（含重要留言）」與「今明行程」。</string>\n</resources>'
        );
      }
      if (!stringsXml.includes('widget_student_hub_desc')) {
        stringsXml = stringsXml.replace(
          '</resources>',
          '    <string name="widget_student_hub_desc">甜心小管家學生百寶箱：課表必帶、放學接送、爸媽留言、悠遊卡餘額、記支出與一頁課表。</string>\n</resources>'
        );
      }
      if (!stringsXml.includes('widget_barcode_desc')) {
        stringsXml = stringsXml.replace(
          '</resources>',
          '    <string name="widget_barcode_desc">甜心小管家手機條碼載具：免開 App 在手機桌面直接出示財政部電子發票條碼。</string>\n</resources>'
        );
      }
      fs.writeFileSync(stringsPath, stringsXml, 'utf8');

      // 2.6 注入 Java 類別 QuickActionsWidgetProvider.java
      const quickActionsJava = `package ${packageName};

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import android.widget.RemoteViews;
import org.json.JSONObject;
import java.io.File;

public class QuickActionsWidgetProvider extends AppWidgetProvider {

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent != null ? intent.getAction() : null;
        if ("com.mattyu.familyledger.ACTION_UPDATE_WIDGETS".equals(action)) {
            try {
                AppWidgetManager appWidgetManager = AppWidgetManager.getInstance(context);
                android.content.ComponentName thisAppWidget = new android.content.ComponentName(context, QuickActionsWidgetProvider.class);
                int[] appWidgetIds = appWidgetManager.getAppWidgetIds(thisAppWidget);
                if (appWidgetIds != null && appWidgetIds.length > 0) {
                    for (int appWidgetId : appWidgetIds) {
                        updateAppWidget(context, appWidgetManager, appWidgetId);
                    }
                }
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    private static void updateAppWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_quick_actions);

        // 嘗試從本地快照讀取當前公帳名稱
        String ledgerName = "家庭記帳本";
        try {
            File dbFile = context.getDatabasePath("RKStorage");
            if (dbFile != null && dbFile.exists()) {
                SQLiteDatabase db = SQLiteDatabase.openDatabase(dbFile.getPath(), null, SQLiteDatabase.OPEN_READONLY);
                Cursor cursor = db.rawQuery("SELECT value FROM catalystLocalStorage WHERE key = ?", new String[]{"@family_ledger_widget_snapshot"});
                if (cursor != null) {
                    if (cursor.moveToFirst()) {
                        String jsonString = cursor.getString(0);
                        JSONObject json = new JSONObject(jsonString);
                        if (json.has("ledgerName")) {
                            ledgerName = json.getString("ledgerName");
                        }
                    }
                    cursor.close();
                }
                db.close();
            }
        } catch (Exception ignored) {
        }

        views.setTextViewText(R.id.quick_widget_badge, ledgerName);

        // 綁定各快捷按鈕的 Deep Link
        setupClick(context, views, R.id.btn_expense, "familyledger://quick-action?mode=expense", 101);
        setupClick(context, views, R.id.btn_scan, "familyledger://quick-action?mode=scan", 102);
        setupClick(context, views, R.id.btn_income, "familyledger://quick-action?mode=income", 103);
        setupClick(context, views, R.id.btn_memo, "familyledger://quick-action?mode=memo", 104);

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }

    private static void setupClick(Context context, RemoteViews views, int viewId, String uriString, int requestCode) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(uriString));
        intent.setClass(context, MainActivity.class);
        intent.setPackage(context.getPackageName());
        intent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_CLEAR_TOP |
            Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        PendingIntent pendingIntent = PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(viewId, pendingIntent);
    }
}
`;
      fs.writeFileSync(path.join(androidJavaDir, 'QuickActionsWidgetProvider.java'), quickActionsJava, 'utf8');

      // 2.7 注入 Java 類別 MemoTodayWidgetProvider.java
      const memoTodayJava = `package ${packageName};

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;

public class MemoTodayWidgetProvider extends AppWidgetProvider {

    private static final String PREFS_NAME = "widget_memo_prefs";
    private static final String KEY_TAB_PREFIX = "tab_";
    private static final String EXTRA_TAB = "extra_tab";
    private static final String ACTION_SWITCH_TAB = "com.mattyu.familyledger.ACTION_SWITCH_MEMO_TAB";

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_SWITCH_TAB.equals(action)) {
            int widgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
            String targetTab = intent.getStringExtra(EXTRA_TAB);
            if (widgetId != AppWidgetManager.INVALID_APPWIDGET_ID && ("todo".equals(targetTab) || "schedule".equals(targetTab))) {
                SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                prefs.edit().putString(KEY_TAB_PREFIX + widgetId, targetTab).apply();
                AppWidgetManager appWidgetManager = AppWidgetManager.getInstance(context);
                updateAppWidget(context, appWidgetManager, widgetId);
            }
            return;
        }
        if ("com.mattyu.familyledger.ACTION_UPDATE_WIDGETS".equals(action) ||
            "com.mattyu.familyledger.ACTION_REFRESH_MEMO".equals(action)) {
            try {
                AppWidgetManager appWidgetManager = AppWidgetManager.getInstance(context);
                android.content.ComponentName thisAppWidget = new android.content.ComponentName(context, MemoTodayWidgetProvider.class);
                int[] appWidgetIds = appWidgetManager.getAppWidgetIds(thisAppWidget);
                if (appWidgetIds != null && appWidgetIds.length > 0) {
                    for (int appWidgetId : appWidgetIds) {
                        updateAppWidget(context, appWidgetManager, appWidgetId);
                    }
                }
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    private static void updateAppWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_memo_today);
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String activeTab = prefs.getString(KEY_TAB_PREFIX + appWidgetId, "todo");
        boolean isScheduleTab = "schedule".equals(activeTab);

        // 更新頂部雙分頁視覺狀態（📋 待辦｜📅 行程）
        views.setInt(R.id.tab_memo_todo, "setBackgroundResource", isScheduleTab ? R.drawable.widget_tab_inactive_bg : R.drawable.widget_tab_active_bg);
        views.setTextColor(R.id.tab_memo_todo, isScheduleTab ? 0xFFCBD5E1 : 0xFFFFFFFF);
        views.setInt(R.id.tab_memo_schedule, "setBackgroundResource", isScheduleTab ? R.drawable.widget_tab_active_bg : R.drawable.widget_tab_inactive_bg);
        views.setTextColor(R.id.tab_memo_schedule, isScheduleTab ? 0xFFFFFFFF : 0xFFCBD5E1);

        // 嘗試讀取本地快照
        String ledgerName = "甜心小管家";
        String[] titles = new String[4];
        String[] badges = new String[4];
        int[] colors = new int[]{0xFF94A3B8, 0xFF94A3B8, 0xFF94A3B8, 0xFF94A3B8};

        try {
            File dbFile = context.getDatabasePath("RKStorage");
            if (dbFile != null && dbFile.exists()) {
                SQLiteDatabase db = SQLiteDatabase.openDatabase(dbFile.getPath(), null, SQLiteDatabase.OPEN_READONLY);
                Cursor cursor = db.rawQuery("SELECT value FROM catalystLocalStorage WHERE key = ?", new String[]{"@family_ledger_widget_snapshot"});
                if (cursor != null) {
                    if (cursor.moveToFirst()) {
                        String jsonString = cursor.getString(0);
                        JSONObject json = new JSONObject(jsonString);
                        if (json.has("ledgerName")) {
                            ledgerName = json.getString("ledgerName");
                        }
                        if (isScheduleTab) {
                            JSONArray items = json.optJSONArray("scheduleItems");
                            if (items != null) {
                                for (int i = 0; i < Math.min(4, items.length()); i++) {
                                    JSONObject s = items.getJSONObject(i);
                                    titles[i] = s.optString("title", "");
                                    badges[i] = s.optString("badgeText", "");
                                    boolean isHighlight = s.optBoolean("isHighlight", false);
                                    boolean isTomorrow = s.optBoolean("isTomorrow", false);
                                    colors[i] = isHighlight ? 0xFF5EEAD4 : (isTomorrow ? 0xFFFDE68A : 0xFF7DD3FC);
                                }
                            }
                        } else if (json.has("pendingMemos")) {
                            JSONArray memos = json.getJSONArray("pendingMemos");
                            for (int i = 0; i < Math.min(4, memos.length()); i++) {
                                JSONObject m = memos.getJSONObject(i);
                                boolean isImportantNotice = m.optBoolean("isImportantNotice", false);
                                boolean isFamilyNotice = m.optBoolean("isFamilyNotice", false);
                                boolean isOverdue = m.optBoolean("isOverdue", false);
                                String cleanTitle = m.has("rawTitle") ? m.getString("rawTitle") : m.optString("title", "");
                                if (isFamilyNotice) {
                                    titles[i] = cleanTitle;
                                    badges[i] = m.optString("badgeText", "留言");
                                    colors[i] = isImportantNotice ? 0xFFFB7185 : 0xFFFDE68A;
                                } else {
                                    titles[i] = (isOverdue ? "⚠️ " : "⭕ ") + cleanTitle;
                                    String date = m.optString("reminderDate", "");
                                    String assignee = m.optString("assigneeName", "");
                                    if (isOverdue) {
                                        badges[i] = "已逾期";
                                        colors[i] = 0xFFF87171;
                                    } else if (!date.isEmpty()) {
                                        badges[i] = date.length() >= 5 ? date.substring(date.length() - 5) : date;
                                        if (!assignee.isEmpty()) badges[i] += " · " + assignee;
                                        colors[i] = 0xFF94A3B8;
                                    } else {
                                        badges[i] = "日常";
                                        if (!assignee.isEmpty()) badges[i] += " · " + assignee;
                                        colors[i] = 0xFF94A3B8;
                                    }
                                }
                            }
                        }
                    }
                    cursor.close();
                }
                db.close();
            }
        } catch (Exception ignored) {
        }

        views.setTextViewText(R.id.memo_widget_badge, ledgerName);

        int[] rowIds = new int[]{R.id.memo_row_1, R.id.memo_row_2, R.id.memo_row_3, R.id.memo_row_4};
        int[] itemIds = new int[]{R.id.memo_item_1, R.id.memo_item_2, R.id.memo_item_3, R.id.memo_item_4};
        int[] badgeIds = new int[]{R.id.memo_badge_1, R.id.memo_badge_2, R.id.memo_badge_3, R.id.memo_badge_4};
        String rowDeepLink = isScheduleTab ? "familyledger://quick-action?mode=calendar" : "familyledger://quick-action?mode=todo";

        if (titles[0] != null) {
            for (int i = 0; i < 4; i++) {
                if (titles[i] != null) {
                    views.setTextViewText(itemIds[i], titles[i]);
                    views.setTextViewText(badgeIds[i], badges[i] != null ? badges[i] : "");
                    views.setTextColor(badgeIds[i], colors[i]);
                    views.setViewVisibility(badgeIds[i], (badges[i] != null && !badges[i].isEmpty()) ? View.VISIBLE : View.GONE);
                    views.setViewVisibility(rowIds[i], View.VISIBLE);
                    setupClick(context, views, rowIds[i], rowDeepLink, 211 + i * 3);
                    setupClick(context, views, itemIds[i], rowDeepLink, 212 + i * 3);
                    setupClick(context, views, badgeIds[i], rowDeepLink, 213 + i * 3);
                } else {
                    views.setViewVisibility(rowIds[i], View.GONE);
                }
            }
        } else {
            views.setTextViewText(R.id.memo_item_1, isScheduleTab ? "✨ 今明尚無排定行程與課表" : "🎉 今日尚無未辦妥之備忘事項");
            views.setViewVisibility(R.id.memo_badge_1, View.GONE);
            views.setViewVisibility(R.id.memo_row_1, View.VISIBLE);
            views.setViewVisibility(R.id.memo_row_2, View.GONE);
            views.setViewVisibility(R.id.memo_row_3, View.GONE);
            views.setViewVisibility(R.id.memo_row_4, View.GONE);
            setupClick(context, views, R.id.memo_row_1, rowDeepLink, 211);
            setupClick(context, views, R.id.memo_item_1, rowDeepLink, 212);
        }

        // 綁定頂部雙分頁切換廣播
        Intent todoTabIntent = new Intent(context, MemoTodayWidgetProvider.class);
        todoTabIntent.setAction(ACTION_SWITCH_TAB);
        todoTabIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        todoTabIntent.putExtra(EXTRA_TAB, "todo");
        views.setOnClickPendingIntent(
            R.id.tab_memo_todo,
            PendingIntent.getBroadcast(context, appWidgetId * 10 + 1, todoTabIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
        );

        Intent scheduleTabIntent = new Intent(context, MemoTodayWidgetProvider.class);
        scheduleTabIntent.setAction(ACTION_SWITCH_TAB);
        scheduleTabIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        scheduleTabIntent.putExtra(EXTRA_TAB, "schedule");
        views.setOnClickPendingIntent(
            R.id.tab_memo_schedule,
            PendingIntent.getBroadcast(context, appWidgetId * 10 + 2, scheduleTabIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
        );

        // 綁定右上角 🔄 手動刷新按鈕
        Intent refreshIntent = new Intent(context, MemoTodayWidgetProvider.class);
        refreshIntent.setAction("com.mattyu.familyledger.ACTION_REFRESH_MEMO");
        PendingIntent refreshPendingIntent = PendingIntent.getBroadcast(
            context,
            301,
            refreshIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.btn_memo_refresh, refreshPendingIntent);

        // 綁定底部 3 顆極速按鈕動作
        setupClick(context, views, R.id.btn_memo_add_expense, "familyledger://quick-action?mode=expense", 201);
        setupClick(context, views, R.id.btn_memo_scan, "familyledger://quick-action?mode=scan", 202);
        setupClick(context, views, R.id.btn_memo_view_all, "familyledger://quick-action?mode=memo", 203);

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }

    private static void setupClick(Context context, RemoteViews views, int viewId, String uriString, int requestCode) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(uriString));
        intent.setClass(context, MainActivity.class);
        intent.setPackage(context.getPackageName());
        intent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_CLEAR_TOP |
            Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        PendingIntent pendingIntent = PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(viewId, pendingIntent);
    }
}
`;
      fs.writeFileSync(path.join(androidJavaDir, 'MemoTodayWidgetProvider.java'), memoTodayJava, 'utf8');

      // 2.8 注入 Java 類別 BarcodeWidgetProvider.java
      const barcodeWidgetJava = `package ${packageName};

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONObject;
import java.io.File;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

public class BarcodeWidgetProvider extends AppWidgetProvider {

    private static final String ACTION_TOGGLE_BARCODE = "com.mattyu.familyledger.ACTION_TOGGLE_BARCODE";
    private static final String PREFS_NAME = "family_ledger_barcode_widget_prefs";
    private static final String PREF_MODE_PREFIX = "barcode_mode_";

    private static final Map<Character, String> CODE39_MAP = new HashMap<>();
    static {
        CODE39_MAP.put('0', "nnnwwnwnn");
        CODE39_MAP.put('1', "wnnwnnnnw");
        CODE39_MAP.put('2', "nnwwnnnnw");
        CODE39_MAP.put('3', "wnwwnnnnn");
        CODE39_MAP.put('4', "nnnwwnnnw");
        CODE39_MAP.put('5', "wnnwwnnnn");
        CODE39_MAP.put('6', "nnwwwnnnn");
        CODE39_MAP.put('7', "nnnwnnwnw");
        CODE39_MAP.put('8', "wnnwnnwnn");
        CODE39_MAP.put('9', "nnwwnnwnn");
        CODE39_MAP.put('A', "wnnnnwnnw");
        CODE39_MAP.put('B', "nnwnnwnnw");
        CODE39_MAP.put('C', "wnwnnwnnn");
        CODE39_MAP.put('D', "nnnnwwnnw");
        CODE39_MAP.put('E', "wnnnwwnnn");
        CODE39_MAP.put('F', "nnwnwwnnn");
        CODE39_MAP.put('G', "nnnnnwwnw");
        CODE39_MAP.put('H', "wnnnnwwnn");
        CODE39_MAP.put('I', "nnwnnwwnn");
        CODE39_MAP.put('J', "nnnnwwwnn");
        CODE39_MAP.put('K', "wnnnnnnww");
        CODE39_MAP.put('L', "nnwnnnnww");
        CODE39_MAP.put('M', "wnwnnnnwn");
        CODE39_MAP.put('N', "nnnnwnnww");
        CODE39_MAP.put('O', "wnnnwnnwn");
        CODE39_MAP.put('P', "nnwnwnnwn");
        CODE39_MAP.put('Q', "nnnnnnwww");
        CODE39_MAP.put('R', "wnnnnnwwn");
        CODE39_MAP.put('S', "nnwnnnwwn");
        CODE39_MAP.put('T', "nnnnwnwwn");
        CODE39_MAP.put('U', "wwnnnnnnw");
        CODE39_MAP.put('V', "nwwnnnnnw");
        CODE39_MAP.put('W', "wwwnnnnnn");
        CODE39_MAP.put('X', "nwnnwnnnw");
        CODE39_MAP.put('Y', "wwnnwnnnn");
        CODE39_MAP.put('Z', "nwwnwnnnn");
        CODE39_MAP.put('-', "nwnnnnwnw");
        CODE39_MAP.put('.', "wwnnnnwnn");
        CODE39_MAP.put(' ', "nwwnnnwnn");
        CODE39_MAP.put('$', "nwnwnwnnn");
        CODE39_MAP.put('/', "nwnwnnnwn");
        CODE39_MAP.put('+', "nwnnnwnwn");
        CODE39_MAP.put('%', "nnnwnwnwn");
        CODE39_MAP.put('*', "nwnnwnwnn");
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_TOGGLE_BARCODE.equals(action)) {
            try {
                AppWidgetManager appWidgetManager = AppWidgetManager.getInstance(context);
                SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                int targetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
                if (targetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
                    String key = PREF_MODE_PREFIX + targetId;
                    String currentMode = prefs.getString(key, "personal");
                    String nextMode = "shared".equals(currentMode) ? "personal" : "shared";
                    prefs.edit().putString(key, nextMode).apply();
                    updateAppWidget(context, appWidgetManager, targetId);
                } else {
                    android.content.ComponentName thisAppWidget = new android.content.ComponentName(context, BarcodeWidgetProvider.class);
                    int[] appWidgetIds = appWidgetManager.getAppWidgetIds(thisAppWidget);
                    if (appWidgetIds != null && appWidgetIds.length > 0) {
                        for (int appWidgetId : appWidgetIds) {
                            String key = PREF_MODE_PREFIX + appWidgetId;
                            String currentMode = prefs.getString(key, "personal");
                            String nextMode = "shared".equals(currentMode) ? "personal" : "shared";
                            prefs.edit().putString(key, nextMode).apply();
                            updateAppWidget(context, appWidgetManager, appWidgetId);
                        }
                    }
                }
            } catch (Exception ignored) {
            }
            return;
        }
        if ("com.mattyu.familyledger.ACTION_UPDATE_WIDGETS".equals(action) ||
            "com.mattyu.familyledger.ACTION_REFRESH_BARCODE".equals(action)) {
            try {
                AppWidgetManager appWidgetManager = AppWidgetManager.getInstance(context);
                android.content.ComponentName thisAppWidget = new android.content.ComponentName(context, BarcodeWidgetProvider.class);
                int[] appWidgetIds = appWidgetManager.getAppWidgetIds(thisAppWidget);
                if (appWidgetIds != null && appWidgetIds.length > 0) {
                    for (int appWidgetId : appWidgetIds) {
                        updateAppWidget(context, appWidgetManager, appWidgetId);
                    }
                }
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onDeleted(Context context, int[] appWidgetIds) {
        super.onDeleted(context, appWidgetIds);
        if (appWidgetIds == null) return;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit();
        for (int appWidgetId : appWidgetIds) {
            editor.remove(PREF_MODE_PREFIX + appWidgetId);
        }
        editor.apply();
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    private static Bitmap renderCode39Bitmap(String rawText, int widthPx, int heightPx) {
        if (rawText == null) return null;
        String clean = rawText.trim().toUpperCase(Locale.ROOT);
        if (clean.isEmpty()) return null;
        if (clean.startsWith("*") && clean.endsWith("*") && clean.length() >= 2) {
            clean = clean.substring(1, clean.length() - 1);
        }
        if (clean.isEmpty() || clean.contains("*")) return null;

        String encoded = "*" + clean + "*";
        for (int i = 0; i < encoded.length(); i++) {
            if (!CODE39_MAP.containsKey(encoded.charAt(i))) {
                return null;
            }
        }

        int quietUnits = 6;
        int totalUnits = quietUnits * 2 + encoded.length() * 15 + (encoded.length() - 1);
        int modulePx = Math.max(4, widthPx / totalUnits);
        int bmpWidth = totalUnits * modulePx;

        Bitmap bitmap = Bitmap.createBitmap(bmpWidth, heightPx, Bitmap.Config.RGB_565);
        Canvas canvas = new Canvas(bitmap);
        canvas.drawColor(Color.WHITE);

        Paint paint = new Paint();
        paint.setColor(Color.BLACK);
        paint.setAntiAlias(false);
        paint.setStyle(Paint.Style.FILL);

        int cursorX = quietUnits * modulePx;

        for (int c = 0; c < encoded.length(); c++) {
            String pattern = CODE39_MAP.get(encoded.charAt(c));
            if (pattern == null) continue;
            for (int p = 0; p < pattern.length(); p++) {
                int units = (pattern.charAt(p) == 'w') ? 3 : 1;
                int segWidth = units * modulePx;
                if (p % 2 == 0) {
                    canvas.drawRect(cursorX, 0, cursorX + segWidth, heightPx, paint);
                }
                cursorX += segWidth;
            }
            if (c < encoded.length() - 1) {
                cursorX += modulePx;
            }
        }

        return bitmap;
    }

    private static void updateAppWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_barcode);

        String fallbackBarcode = "";
        String fallbackOwner = "";
        boolean fallbackIsShared = false;
        String personalBarcode = "";
        String personalOwner = "";
        String sharedBarcode = "";
        String sharedOwner = "";

        try {
            File dbFile = context.getDatabasePath("RKStorage");
            if (dbFile != null && dbFile.exists()) {
                SQLiteDatabase db = SQLiteDatabase.openDatabase(dbFile.getPath(), null, SQLiteDatabase.OPEN_READONLY);
                Cursor cursor = db.rawQuery("SELECT value FROM catalystLocalStorage WHERE key = ?", new String[]{"@family_ledger_widget_snapshot"});
                if (cursor != null) {
                    if (cursor.moveToFirst()) {
                        String jsonString = cursor.getString(0);
                        JSONObject json = new JSONObject(jsonString);
                        fallbackBarcode = json.optString("mobileBarcode", "").trim();
                        fallbackOwner = json.optString("mobileBarcodeOwnerName", "").trim();
                        fallbackIsShared = json.optBoolean("mobileBarcodeIsShared", false);
                        personalBarcode = json.optString("personalMobileBarcode", "").trim();
                        personalOwner = json.optString("personalMobileBarcodeOwnerName", "").trim();
                        sharedBarcode = json.optString("sharedMobileBarcode", "").trim();
                        sharedOwner = json.optString("sharedMobileBarcodeOwnerName", "").trim();
                    }
                    cursor.close();
                }
                db.close();
            }
        } catch (Exception ignored) {
        }

        boolean canToggle = !personalBarcode.isEmpty() && !sharedBarcode.isEmpty() && !personalBarcode.equalsIgnoreCase(sharedBarcode);
        String activeBarcode = "";
        String activeOwner = "";
        boolean activeIsShared = false;

        if (canToggle) {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String mode = prefs.getString(PREF_MODE_PREFIX + appWidgetId, "personal");
            if ("shared".equals(mode)) {
                activeBarcode = sharedBarcode;
                activeOwner = sharedOwner;
                activeIsShared = true;
            } else {
                activeBarcode = personalBarcode;
                activeOwner = personalOwner;
                activeIsShared = false;
            }
        } else if (!sharedBarcode.isEmpty() && (personalBarcode.isEmpty() || sharedBarcode.equalsIgnoreCase(personalBarcode))) {
            activeBarcode = sharedBarcode;
            activeOwner = sharedOwner;
            activeIsShared = true;
        } else if (!personalBarcode.isEmpty()) {
            activeBarcode = personalBarcode;
            activeOwner = personalOwner;
            activeIsShared = false;
        } else {
            activeBarcode = fallbackBarcode;
            activeOwner = fallbackOwner;
            activeIsShared = fallbackIsShared;
        }

        String badgeText;
        if (activeIsShared) {
            badgeText = activeOwner.isEmpty() ? "全家共用" : activeOwner + "共用";
            views.setInt(R.id.barcode_mode_badge, "setBackgroundResource", R.drawable.widget_barcode_pill_shared);
            views.setTextColor(R.id.barcode_mode_badge, 0xFF92400E);
        } else {
            badgeText = activeOwner.isEmpty() ? "個人載具" : activeOwner + "個人";
            views.setInt(R.id.barcode_mode_badge, "setBackgroundResource", R.drawable.widget_barcode_pill_personal);
            views.setTextColor(R.id.barcode_mode_badge, 0xFF0369A1);
        }

        Bitmap bmp = activeBarcode.isEmpty() ? null : renderCode39Bitmap(activeBarcode, 1200, 96);
        if (bmp != null) {
            views.setImageViewBitmap(R.id.barcode_image, bmp);
            views.setTextViewText(R.id.barcode_mode_badge, badgeText);
            views.setTextViewText(R.id.barcode_code_text, activeBarcode);
            views.setViewVisibility(R.id.barcode_image, View.VISIBLE);
            views.setViewVisibility(R.id.barcode_footer_row, View.VISIBLE);
            views.setViewVisibility(R.id.barcode_empty_text, View.GONE);

            if (canToggle) {
                Intent switchIntent = new Intent(context, BarcodeWidgetProvider.class);
                switchIntent.setAction(ACTION_TOGGLE_BARCODE);
                switchIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
                PendingIntent switchPendingIntent = PendingIntent.getBroadcast(
                    context,
                    450 + appWidgetId,
                    switchIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );
                views.setOnClickPendingIntent(R.id.btn_barcode_switch, switchPendingIntent);
                views.setViewVisibility(R.id.btn_barcode_switch, View.VISIBLE);
            } else {
                views.setViewVisibility(R.id.btn_barcode_switch, View.GONE);
            }
        } else {
            views.setViewVisibility(R.id.barcode_image, View.GONE);
            views.setViewVisibility(R.id.barcode_footer_row, View.GONE);
            views.setViewVisibility(R.id.barcode_empty_text, View.VISIBLE);
        }

        setupClick(context, views, R.id.widget_barcode_root, "familyledger://quick-action?mode=barcode", 410);
        setupClick(context, views, R.id.barcode_image, "familyledger://quick-action?mode=barcode", 411);
        setupClick(context, views, R.id.barcode_mode_badge, "familyledger://quick-action?mode=barcode", 412);
        setupClick(context, views, R.id.barcode_code_text, "familyledger://quick-action?mode=barcode", 413);
        setupClick(context, views, R.id.barcode_empty_text, "familyledger://quick-action?mode=barcode", 414);

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }

    private static void setupClick(Context context, RemoteViews views, int viewId, String uriString, int requestCode) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(uriString));
        intent.setClass(context, MainActivity.class);
        intent.setPackage(context.getPackageName());
        intent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_CLEAR_TOP |
            Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        PendingIntent pendingIntent = PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(viewId, pendingIntent);
    }
}
`;
      fs.writeFileSync(path.join(androidJavaDir, 'BarcodeWidgetProvider.java'), barcodeWidgetJava, 'utf8');

      // 2.9 注入 Java 類別 StudentHubWidgetProvider.java (3x2 學生上學小管家)
      const studentHubJava = `package ${packageName};

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;

public class StudentHubWidgetProvider extends AppWidgetProvider {

    private static final String PREFS_NAME = "widget_student_prefs";
    private static final String KEY_INDEX_PREFIX = "idx_";
    private static final String ACTION_NEXT_STUDENT = "com.mattyu.familyledger.ACTION_NEXT_STUDENT";

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_NEXT_STUDENT.equals(action)) {
            int widgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
            if (widgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
                SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                int currentIdx = prefs.getInt(KEY_INDEX_PREFIX + widgetId, 0);
                prefs.edit().putInt(KEY_INDEX_PREFIX + widgetId, currentIdx + 1).apply();
                updateAppWidget(context, AppWidgetManager.getInstance(context), widgetId);
            }
            return;
        }
        if ("com.mattyu.familyledger.ACTION_UPDATE_WIDGETS".equals(action) ||
            "com.mattyu.familyledger.ACTION_REFRESH_STUDENT".equals(action)) {
            try {
                AppWidgetManager appWidgetManager = AppWidgetManager.getInstance(context);
                android.content.ComponentName thisAppWidget = new android.content.ComponentName(context, StudentHubWidgetProvider.class);
                int[] appWidgetIds = appWidgetManager.getAppWidgetIds(thisAppWidget);
                if (appWidgetIds != null && appWidgetIds.length > 0) {
                    for (int appWidgetId : appWidgetIds) {
                        updateAppWidget(context, appWidgetManager, appWidgetId);
                    }
                }
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    private static void updateAppWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_student_hub);
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        int selectedIdx = prefs.getInt(KEY_INDEX_PREFIX + appWidgetId, 0);

        String headerText = "🎒 學生上學小管家";
        String posterBtnLabel = "📅 一頁課表";
        String line1 = "☀️ 尚未建立家庭課表";
        String line2 = "🏡 開啟 App 即可設定週課表與接送";
        String line3 = "✨ 目前無特別交代事項";
        String transitLabel = "🚌 悠遊卡";
        boolean transitLow = false;
        String targetMemberId = "";
        int totalStudents = 0;

        try {
            File dbFile = context.getDatabasePath("RKStorage");
            if (dbFile != null && dbFile.exists()) {
                SQLiteDatabase db = SQLiteDatabase.openDatabase(dbFile.getPath(), null, SQLiteDatabase.OPEN_READONLY);
                Cursor cursor = db.rawQuery("SELECT value FROM catalystLocalStorage WHERE key = ?", new String[]{"@family_ledger_widget_snapshot"});
                if (cursor != null) {
                    if (cursor.moveToFirst()) {
                        JSONObject json = new JSONObject(cursor.getString(0));
                        JSONArray cards = json.optJSONArray("studentCards");
                        if (cards != null && cards.length() > 0) {
                            totalStudents = cards.length();
                            int safeIdx = ((selectedIdx % totalStudents) + totalStudents) % totalStudents;
                            JSONObject c = cards.getJSONObject(safeIdx);
                            String name = c.optString("memberName", "學生");
                            String dayLabel = c.optString("dayLabel", "今日");
                            String ttMode = c.optString("timetableMode", "school");
                            String customHeader = c.optString("headerTitle", "");
                            if (!customHeader.isEmpty()) {
                                headerText = customHeader;
                            } else if ("schedule".equals(ttMode)) {
                                headerText = "🗓️ " + name + " · " + dayLabel + "排程";
                            } else {
                                headerText = "🎒 " + name + " · " + dayLabel + "上學";
                            }
                            String customPosterBtn = c.optString("posterBtnLabel", "");
                            if (!customPosterBtn.isEmpty()) {
                                posterBtnLabel = customPosterBtn;
                            } else if ("schedule".equals(ttMode)) {
                                posterBtnLabel = "📅 一頁排程";
                            }
                            line1 = c.optString("line1", line1);
                            line2 = c.optString("line2", line2);
                            line3 = c.optString("line3", line3);
                            targetMemberId = c.optString("memberId", "");
                            if (c.has("transitCardBalance") && !c.isNull("transitCardBalance")) {
                                int bal = c.optInt("transitCardBalance", 0);
                                transitLabel = "🚌 $" + bal;
                                transitLow = c.optBoolean("transitCardLow", false);
                            }
                        }
                    }
                    cursor.close();
                }
                db.close();
            }
        } catch (Exception ignored) {
        }

        views.setTextViewText(R.id.student_widget_header, headerText);
        views.setTextViewText(R.id.student_line_1, line1);
        views.setTextViewText(R.id.student_line_2, line2);
        views.setTextViewText(R.id.student_line_3, line3);
        views.setTextViewText(R.id.btn_student_transit, transitLabel);
        views.setTextViewText(R.id.btn_student_poster, posterBtnLabel);
        views.setInt(R.id.btn_student_transit, "setBackgroundResource", transitLow ? R.drawable.widget_student_pill_low_bg : R.drawable.widget_btn_bg);
        views.setTextColor(R.id.btn_student_transit, transitLow ? 0xFFFDBA74 : 0xFF7DD3FC);

        views.setViewVisibility(R.id.btn_student_switch, totalStudents > 1 ? View.VISIBLE : View.GONE);
        if (totalStudents > 1) {
            Intent switchIntent = new Intent(context, StudentHubWidgetProvider.class);
            switchIntent.setAction(ACTION_NEXT_STUDENT);
            switchIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
            PendingIntent switchPi = PendingIntent.getBroadcast(
                context,
                appWidgetId * 10 + 7,
                switchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            views.setOnClickPendingIntent(R.id.btn_student_switch, switchPi);
            views.setOnClickPendingIntent(R.id.student_widget_header, switchPi);
        }

        Intent refreshIntent = new Intent(context, StudentHubWidgetProvider.class);
        refreshIntent.setAction("com.mattyu.familyledger.ACTION_REFRESH_STUDENT");
        views.setOnClickPendingIntent(
            R.id.btn_student_refresh,
            PendingIntent.getBroadcast(context, 401, refreshIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
        );

        String memberQuery = targetMemberId.isEmpty() ? "" : "&memberId=" + Uri.encode(targetMemberId);
        String calendarUri = "familyledger://quick-action?mode=calendar" + memberQuery;
        String transitUri = "familyledger://quick-action?mode=transit" + memberQuery;
        String expenseUri = "familyledger://quick-action?mode=expense" + memberQuery;
        String posterUri = "familyledger://quick-action?mode=timetable" + memberQuery;

        setupClick(context, views, R.id.student_body_container, calendarUri, appWidgetId * 10 + 1);
        setupClick(context, views, R.id.student_line_1, calendarUri, appWidgetId * 10 + 2);
        setupClick(context, views, R.id.student_line_2, calendarUri, appWidgetId * 10 + 3);
        setupClick(context, views, R.id.student_line_3, calendarUri, appWidgetId * 10 + 4);
        setupClick(context, views, R.id.btn_student_transit, transitUri, appWidgetId * 10 + 5);
        setupClick(context, views, R.id.btn_student_expense, expenseUri, appWidgetId * 10 + 6);
        setupClick(context, views, R.id.btn_student_poster, posterUri, appWidgetId * 10 + 8);

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }

    private static void setupClick(Context context, RemoteViews views, int viewId, String uriString, int requestCode) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(uriString));
        intent.setClass(context, MainActivity.class);
        intent.setPackage(context.getPackageName());
        intent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_CLEAR_TOP |
            Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        PendingIntent pendingIntent = PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(viewId, pendingIntent);
    }
}
`;
      fs.writeFileSync(path.join(androidJavaDir, 'StudentHubWidgetProvider.java'), studentHubJava, 'utf8');

      return config;
    },
  ]);

  return config;
}

module.exports = withAndroidWidgets;

