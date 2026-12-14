/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('fs') as any;
const os = require('os') as any;
const path = require('path') as any;

describe('withAndroidWidgets plugin - 4x1 手機條碼載具小工具版面與預覽檢查', () => {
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

  it('應產生無上下文字的純白滿版條碼佈局、無 <View> 的向量預覽，且 Java Provider 不引用已移除 ID', async () => {
    const configPlugins = require('@expo/config-plugins');
    let dangerousHandler: ((cfg: any) => Promise<any>) | undefined;

    jest
      .spyOn(configPlugins, 'withAndroidManifest')
      .mockImplementation((cfg: any) => cfg);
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
      name: '甜心記帳本',
      slug: 'family-ledger',
      android: { package: 'com.mattyu.familyledger' },
    });

    expect(dangerousHandler).toBeDefined();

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
    const barcodeProviderJava = fs.readFileSync(javaPath, 'utf8');

    // 1. 驗證 widget_barcode.xml（選項 2：無上下文字、純白滿版 fitXY、無非法 <View>）
    expect(barcodeLayout).not.toMatch(/<View[\s>]/);
    expect(barcodeLayout).toContain('<FrameLayout');
    expect(barcodeLayout).toContain('android:scaleType="fitXY"');
    expect(barcodeLayout).toContain('android:id="@+id/barcode_image"');
    expect(barcodeLayout).toContain('android:id="@+id/barcode_empty_text"');
    expect(barcodeLayout).not.toContain('barcode_widget_label');
    expect(barcodeLayout).not.toContain('barcode_code_text');
    expect(barcodeLayout).not.toContain('btn_barcode_refresh');

    // 2. 驗證 widget_barcode_preview.xml（不含 <View> 標籤，改用 VectorDrawable）
    expect(barcodePreviewLayout).not.toMatch(/<View[\s>]/);
    expect(barcodePreviewLayout).toContain('<FrameLayout');
    expect(barcodePreviewLayout).toContain('android:src="@drawable/widget_barcode_preview_bars"');
    expect(barcodePreviewLayout).toContain('android:scaleType="fitXY"');

    // 3. 驗證 widget_barcode_preview_bars.xml 為合法 <vector> 且包含黑條 pathData
    expect(previewBarsVector).toContain('<vector');
    expect(previewBarsVector).toContain('android:viewportWidth="167"');
    expect(previewBarsVector).toContain('android:viewportHeight="40"');
    expect(previewBarsVector).toContain('android:fillColor="#FFFFFF"');
    expect(previewBarsVector).toContain('android:fillColor="#000000"');
    expect(previewBarsVector).toMatch(/android:pathData="M4,0h/);

    // 4. 驗證 BarcodeWidgetProvider.java 不引用已刪除的 View ID，且採用 RGB_565 與 quietUnits = 4
    expect(barcodeProviderJava).not.toContain('barcode_widget_label');
    expect(barcodeProviderJava).not.toContain('barcode_code_text');
    expect(barcodeProviderJava).not.toContain('btn_barcode_refresh');
    expect(barcodeProviderJava).toContain('Bitmap.Config.RGB_565');
    expect(barcodeProviderJava).toContain('int quietUnits = 4;');
    expect(barcodeProviderJava).toContain('renderCode39Bitmap(barcode, 1200, 96)');
  });
});
