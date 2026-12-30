/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('fs') as any;
const os = require('os') as any;
const path = require('path') as any;

describe('withAndroidWidgets plugin - 4x1 黃金比例手機條碼載具小工具與秒切機制檢查', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-ledger-widgets-'));
    fs.mkdirSync(path.join(tmpDir, 'android'), { recursive: true });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('應產生黃金比例條碼佈局、色標與切換膠囊資源、無 <View> 預覽，並正確註冊 ACTION_TOGGLE_BARCODE', async () => {
    const configPlugins = require('@expo/config-plugins');
    let manifestHandler: ((cfg: any) => Promise<any>) | undefined;
    let dangerousHandler: ((cfg: any) => Promise<any>) | undefined;

    jest
      .spyOn(configPlugins, 'withAndroidManifest')
      .mockImplementation((cfg: any, handler: any) => {
        if (typeof handler === 'function') {
          manifestHandler = handler;
        }
        return cfg;
      });
    jest
      .spyOn(configPlugins, 'withMainActivity')
      .mockImplementation((cfg: any) => cfg);
    jest
      .spyOn(configPlugins, 'withDangerousMod')
      .mockImplementation((cfg: any, args: any) => {
        if (Array.isArray(args) && args[0] === 'android' && typeof args[1] === 'function') {
          dangerousHandler = args[1];
        }
        return cfg;
      });

    const withAndroidWidgets = require('../../../plugins/withAndroidWidgets');
    withAndroidWidgets({
      name: '甜心小管家',
      slug: 'family-ledger',
      android: { package: 'com.mattyu.familyledger' },
    });

    expect(manifestHandler).toBeDefined();
    expect(dangerousHandler).toBeDefined();

    // 驗證 Manifest 註冊 ACTION_TOGGLE_BARCODE
    const manifestConfig: any = {
      android: { package: 'com.mattyu.familyledger' },
      modResults: {
        manifest: {
          application: [
            {
              receiver: [],
            },
          ],
        },
      },
    };
    const updatedManifestConfig = await manifestHandler!(manifestConfig);
    const receivers = updatedManifestConfig.modResults.manifest.application[0].receiver;
    const memoReceiver = receivers.find(
      (r: any) => r.$['android:name'] === '.MemoTodayWidgetProvider'
    );
    expect(memoReceiver).toBeDefined();
    expect(memoReceiver.$['android:label']).toBe('甜心小管家 - 今日生活看板');
    const memoActions = memoReceiver['intent-filter'][0].action.map(
      (a: any) => a.$['android:name']
    );
    expect(memoActions).toContain('com.mattyu.familyledger.ACTION_SWITCH_MEMO_TAB');

    const studentReceiver = receivers.find(
      (r: any) => r.$['android:name'] === '.StudentHubWidgetProvider'
    );
    expect(studentReceiver).toBeDefined();
    expect(studentReceiver.$['android:label']).toBe('甜心小管家 - 學生上學小管家');
    const studentActions = studentReceiver['intent-filter'][0].action.map(
      (a: any) => a.$['android:name']
    );
    expect(studentActions).toContain('com.mattyu.familyledger.ACTION_NEXT_STUDENT');

    const barcodeReceiver = receivers.find(
      (r: any) => r.$['android:name'] === '.BarcodeWidgetProvider'
    );
    expect(barcodeReceiver).toBeDefined();
    const receiverActions = barcodeReceiver['intent-filter'][0].action.map(
      (a: any) => a.$['android:name']
    );
    expect(receiverActions).toContain('com.mattyu.familyledger.ACTION_TOGGLE_BARCODE');

    // 驗證 DangerousMod 產出之 XML 與 Java
    await dangerousHandler!({
      modRequest: { projectRoot: tmpDir },
      android: { package: 'com.mattyu.familyledger' },
    });

    const resDir = path.join(tmpDir, 'android', 'app', 'src', 'main', 'res');
    const javaPath = path.join(
      tmpDir,
      'android',
      'app',
      'src',
      'main',
      'java',
      'com',
      'mattyu',
      'familyledger',
      'BarcodeWidgetProvider.java'
    );

    const barcodeLayout = fs.readFileSync(
      path.join(resDir, 'layout', 'widget_barcode.xml'),
      'utf8'
    );
    const barcodePreviewLayout = fs.readFileSync(
      path.join(resDir, 'layout', 'widget_barcode_preview.xml'),
      'utf8'
    );
    const previewBarsVector = fs.readFileSync(
      path.join(resDir, 'drawable', 'widget_barcode_preview_bars.xml'),
      'utf8'
    );
    const pillSharedXml = fs.readFileSync(
      path.join(resDir, 'drawable', 'widget_barcode_pill_shared.xml'),
      'utf8'
    );
    const pillPersonalXml = fs.readFileSync(
      path.join(resDir, 'drawable', 'widget_barcode_pill_personal.xml'),
      'utf8'
    );
    const switchBgXml = fs.readFileSync(
      path.join(resDir, 'drawable', 'widget_barcode_switch_bg.xml'),
      'utf8'
    );
    const barcodeProviderJava = fs.readFileSync(javaPath, 'utf8');

    // 1. 驗證 3 個膠囊 Drawable XML
    expect(pillSharedXml).toContain('#FEF3C7');
    expect(pillSharedXml).toContain('#F59E0B');
    expect(pillPersonalXml).toContain('#E0F2FE');
    expect(pillPersonalXml).toContain('#38BDF8');
    expect(switchBgXml).toContain('#F1F5F9');
    expect(switchBgXml).toContain('#CBD5E1');

    // 2. 驗證 widget_barcode.xml（精簡留白、全數 dp 字體、純文字膠囊、無 <View> 標籤）
    expect(barcodeLayout).not.toMatch(/<View[\s>]/);
    expect(barcodeLayout).not.toContain('sp"');
    expect(barcodeLayout).toContain('android:paddingTop="5dp"');
    expect(barcodeLayout).toContain('android:paddingBottom="4dp"');
    expect(barcodeLayout).toContain('android:layout_marginBottom="2dp"');
    expect(barcodeLayout).toContain('android:textSize="9.5dp"');
    expect(barcodeLayout).toContain('android:textSize="11dp"');
    expect(barcodeLayout).toContain('android:text="全家共用"');
    expect(barcodeLayout).not.toContain('⭐');
    expect(barcodeLayout).toContain('android:scaleType="fitXY"');
    expect(barcodeLayout).toContain('android:id="@+id/barcode_image"');
    expect(barcodeLayout).toContain('android:id="@+id/barcode_footer_row"');
    expect(barcodeLayout).toContain('android:id="@+id/barcode_mode_badge"');
    expect(barcodeLayout).toContain('android:id="@+id/barcode_code_text"');
    expect(barcodeLayout).toContain('android:id="@+id/btn_barcode_switch"');
    expect(barcodeLayout).toContain('android:id="@+id/barcode_empty_text"');
    expect(barcodeLayout).not.toContain('barcode_widget_label');
    expect(barcodeLayout).not.toContain('btn_barcode_refresh');

    // 3. 驗證 widget_barcode_preview.xml（不含 <View> 標籤、全數 dp 字體、純文字預覽膠囊）
    expect(barcodePreviewLayout).not.toMatch(/<View[\s>]/);
    expect(barcodePreviewLayout).not.toContain('sp"');
    expect(barcodePreviewLayout).toContain('android:paddingTop="5dp"');
    expect(barcodePreviewLayout).toContain('android:paddingBottom="4dp"');
    expect(barcodePreviewLayout).toContain('android:layout_marginBottom="2dp"');
    expect(barcodePreviewLayout).toContain('android:textSize="9.5dp"');
    expect(barcodePreviewLayout).toContain('android:textSize="11dp"');
    expect(barcodePreviewLayout).toContain('android:text="智爸共用"');
    expect(barcodePreviewLayout).not.toContain('⭐');
    expect(barcodePreviewLayout).toContain('android:src="@drawable/widget_barcode_preview_bars"');
    expect(barcodePreviewLayout).toContain('android:scaleType="fitXY"');
    expect(barcodePreviewLayout).toContain('@drawable/widget_barcode_pill_shared');
    expect(barcodePreviewLayout).toContain('⇄ 切換');

    // 4. 驗證 widget_barcode_preview_bars.xml 為合法 <vector>（quietUnits = 6 => viewportWidth = 171）
    expect(previewBarsVector).toContain('<vector');
    expect(previewBarsVector).toContain('android:viewportWidth="171"');
    expect(previewBarsVector).toContain('android:viewportHeight="40"');
    expect(previewBarsVector).toContain('android:fillColor="#FFFFFF"');
    expect(previewBarsVector).toContain('android:fillColor="#000000"');
    expect(previewBarsVector).toMatch(/android:pathData="M6,0h/);

    // 5. 驗證 BarcodeWidgetProvider.java 支援純文字色標與桌面秒切且無殘留已移除 ID
    expect(barcodeProviderJava).not.toContain('barcode_widget_label');
    expect(barcodeProviderJava).not.toContain('btn_barcode_refresh');
    expect(barcodeProviderJava).not.toContain('⭐');
    expect(barcodeProviderJava).not.toContain('👤');
    expect(barcodeProviderJava).toContain('activeOwner + "共用"');
    expect(barcodeProviderJava).toContain('activeOwner + "個人"');
    expect(barcodeProviderJava).toContain('ACTION_TOGGLE_BARCODE');
    expect(barcodeProviderJava).toContain('SharedPreferences');
    expect(barcodeProviderJava).toContain('widget_barcode_pill_shared');
    expect(barcodeProviderJava).toContain('widget_barcode_pill_personal');
    expect(barcodeProviderJava).toContain('btn_barcode_switch');
    expect(barcodeProviderJava).toContain('Bitmap.Config.RGB_565');
    expect(barcodeProviderJava).toContain('int quietUnits = 6;');
    expect(barcodeProviderJava).toContain('renderCode39Bitmap(activeBarcode, 1200, 96)');

    // 6. 驗證 3x2 今日生活看板（待辦｜行程雙分頁）無 <View> 標籤且包含雙分頁資源
    const memoLayout = fs.readFileSync(
      path.join(resDir, 'layout', 'widget_memo_today.xml'),
      'utf8'
    );
    const memoPreviewLayout = fs.readFileSync(
      path.join(resDir, 'layout', 'widget_memo_today_preview.xml'),
      'utf8'
    );
    const memoJava = fs.readFileSync(
      path.join(tmpDir, 'android', 'app', 'src', 'main', 'java', 'com', 'mattyu', 'familyledger', 'MemoTodayWidgetProvider.java'),
      'utf8'
    );
    expect(memoLayout).not.toMatch(/<View[\s>]/);
    expect(memoPreviewLayout).not.toMatch(/<View[\s>]/);
    expect(memoLayout).toContain('📋 待辦');
    expect(memoLayout).toContain('📅 行程');
    expect(memoJava).toContain('ACTION_SWITCH_MEMO_TAB');
    expect(memoJava).toContain('scheduleItems');
    expect(memoJava).toContain('isImportantNotice');

    // 7. 驗證 3x2 學生上學小管家無 <View> 標籤且底部為 悠遊卡｜記支出｜一頁課表
    const studentLayout = fs.readFileSync(
      path.join(resDir, 'layout', 'widget_student_hub.xml'),
      'utf8'
    );
    const studentPreviewLayout = fs.readFileSync(
      path.join(resDir, 'layout', 'widget_student_hub_preview.xml'),
      'utf8'
    );
    const studentJava = fs.readFileSync(
      path.join(tmpDir, 'android', 'app', 'src', 'main', 'java', 'com', 'mattyu', 'familyledger', 'StudentHubWidgetProvider.java'),
      'utf8'
    );
    expect(studentLayout).not.toMatch(/<View[\s>]/);
    expect(studentPreviewLayout).not.toMatch(/<View[\s>]/);
    expect(studentLayout).toContain('💸 記支出');
    expect(studentLayout).toContain('📅 一頁課表');
    expect(studentLayout).toContain('btn_student_transit');
    expect(studentJava).toContain('studentCards');
    expect(studentJava).toContain('ACTION_NEXT_STUDENT');
    expect(studentJava).toContain('headerTitle');
    expect(studentJava).toContain('posterBtnLabel');
    expect(studentJava).toContain('timetableMode');
    expect(studentJava).toContain('一頁排程');
    expect(studentJava).toContain('mode=calendar');
    expect(studentJava).toContain('mode=timetable');
    expect(studentJava).toContain('mode=transit');
    expect(studentJava).toContain('mode=expense');
    expect(studentJava).toContain('memberQuery');
    expect(studentJava).toContain('transitUri');
    expect(studentJava).toContain('expenseUri');
  });
});
