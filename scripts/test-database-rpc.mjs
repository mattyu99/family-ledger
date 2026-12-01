import fs from 'fs';
import path from 'path';
import { createClient } from '@supabase/supabase-js';

// 1. 自動載入本地 .env
if (!process.env.SUPABASE_URL && !process.env.EXPO_PUBLIC_SUPABASE_URL) {
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      const envContent = fs.readFileSync(envPath, 'utf-8');
      envContent.split('\n').forEach(line => {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
          const [key, ...vals] = trimmed.split('=');
          const k = key.trim();
          const v = vals.join('=').trim().replace(/^['"]|['"]$/g, '');
          if (!process.env[k]) {
            process.env[k] = v;
          }
        }
      });
    }
  } catch {}
}

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_KEY;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

// 專屬 CI/CD 自動化測試沙盒帳本 (絕不使用使用者生產/正式帳本)
const SANDBOX_LEDGER_ID = process.env.TEST_LEDGER_ID || '00000000-0000-4000-8000-000000000000';
const TARGET_LEDGER_ID = SANDBOX_LEDGER_ID;

// 安全守門防護：若發現指向生產帳本，強制中斷防污染
const PRODUCTION_LEDGER_ID = 'ab10fe7e-d0d8-4bc9-b338-24620d26d924';
if (TARGET_LEDGER_ID === PRODUCTION_LEDGER_ID) {
  console.error('🚫 安全防護觸發：嚴禁在正式使用者帳本上執行自動化 RPC 測試！已強制終止。');
  process.exit(1);
}

if (!SUPABASE_URL || !ANON_KEY) {
  console.error('❌ 錯誤：未找到 Supabase URL 或 ANON_KEY 環境變數');
  process.exit(1);
}

// 嚴格使用標準 anon_key 建立未登入訪客客戶端 (檢驗零金鑰架構真實防護能力)
class DummyWS {}
const anonClient = createClient(SUPABASE_URL, ANON_KEY, {
  auth: { persistSession: false },
  realtime: { transport: DummyWS },
});

// 管理金鑰客戶端（僅用於沙盒帳本初始化與測試完畢後 100% 清理 Teardown）
const serviceClient = SERVICE_ROLE_KEY ? createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
  realtime: { transport: DummyWS },
}) : null;

async function runRpcTests() {
  console.log('====================================================');
  console.log('🛡️  開始執行 Supabase 零金鑰架構 (Zero-Token) 預存程序自動測試');
  console.log(`📌 測試專用隔離沙盒帳本 ID: ${TARGET_LEDGER_ID}`);
  console.log('====================================================\n');
  let hasFailed = false;

  // 啟動前清空沙盒帳本殘餘測試明細 (確保絕對純淨)
  if (serviceClient) {
    try {
      await serviceClient.from('transactions').delete().eq('ledger_id', TARGET_LEDGER_ID);
    } catch {}
  }

  // ----------------------------------------------------------------------------
  // 測試 1：未登入匿名訪客呼叫 secure_batch_add_transactions 必須被雲端安全拒絕
  // ----------------------------------------------------------------------------
  const testTxId = '00000000-0000-4000-8000-' + Date.now().toString().slice(-12);
  try {
    console.log('▶ [測試 1] 驗證未登入訪客寫入 secure_batch_add_transactions 權限攔截...');

    const dummyMemberId = '00000000-0000-4000-8000-000000000001';
    const { data: addRes, error: addErr } = await anonClient.rpc('secure_batch_add_transactions', {
      p_transactions: [{
        id: testTxId,
        ledger_id: TARGET_LEDGER_ID,
        creator_id: dummyMemberId,
        paid_by: dummyMemberId,
        amount: 1,
        type: 'expense',
        note: '[AUTOMATED_TEST_RPC_VERIFICATION]',
        transacted_at: new Date().toISOString(),
      }],
    });

    if (addErr || (addRes && addRes.success === false)) {
      console.log('   ✅ 測試 1 通過: 未登入匿名訪客寫入交易已被雲端安全拒絕');
    } else {
      console.error('   ❌ 測試 1 失敗: 未登入匿名訪客竟然成功寫入交易:', addRes);
      hasFailed = true;
      try {
        if (serviceClient) {
          await serviceClient.from('transactions').delete().eq('id', testTxId);
        } else {
          await anonClient.from('transactions').delete().eq('id', testTxId);
        }
      } catch {}
    }
  } catch (e) {
    console.error('   ❌ 測試 1 拋出例外:', e);
    hasFailed = true;
  }

  // ----------------------------------------------------------------------------
  // 測試 2：未授權訪客試圖修改帳本名稱 (未帶正確 PIN 碼)
  // ----------------------------------------------------------------------------
  try {
    console.log('\n▶ [測試 2] 驗證 secure_update_ledger 未授權竄改防護...');
    const { data: updateRes, error: updateErr } = await anonClient.rpc('secure_update_ledger', {
      p_ledger_id: TARGET_LEDGER_ID,
      p_payload: { name: 'ILLEGAL_ALTERATION_ATTEMPT' },
      p_operator_id: null,
      p_admin_pin: 'INCORRECT_PIN_999999',
    });

    if (
      updateErr ||
      (updateRes && updateRes.success === false && ['unauthorized', 'pin_locked'].includes(updateRes.error))
    ) {
      console.log('   ✅ 測試 2 通過: 未授權竄改帳本已被安全阻擋');
    } else {
      console.error('   ❌ 測試 2 失敗: 未授權操作未被正確攔截:', updateErr || updateRes);
      hasFailed = true;
    }
  } catch (e) {
    console.error('   ❌ 測試 2 拋出例外:', e);
    hasFailed = true;
  }

  // ----------------------------------------------------------------------------
  // 測試 3：邀請碼長度與防呆格式驗證 (secure_set_invite_code)
  // ----------------------------------------------------------------------------
  try {
    console.log('\n▶ [測試 3] 驗證 secure_set_invite_code 參數與安全防呆...');
    const { data: codeRes, error: codeErr } = await anonClient.rpc('secure_set_invite_code', {
      p_ledger_id: TARGET_LEDGER_ID,
      p_invite_code: 'AB', // 長度不足 3 碼
      p_operator_id: null,
      p_admin_pin: 'INCORRECT_PIN_999999',
    });

    if (
      codeErr ||
      (codeRes && codeRes.success === false && ['invalid_code_length', 'unauthorized', 'pin_locked'].includes(codeRes.error))
    ) {
      console.log('   ✅ 測試 3 通過: 不合法邀請碼格式或未授權操作已被正確拒絕');
    } else {
      console.error('   ❌ 測試 3 失敗: 邀請碼格式防呆或權限驗證未生效:', codeErr || codeRes);
      hasFailed = true;
    }
  } catch (e) {
    console.error('   ❌ 測試 3 拋出例外:', e);
    hasFailed = true;
  }

  // ----------------------------------------------------------------------------
  // 測試 4：成員移除安全權限防護 (secure_remove_member)
  // ----------------------------------------------------------------------------
  try {
    console.log('\n▶ [測試 4] 驗證 secure_remove_member 移除權限查核...');
    const dummyUserId = '00000000-0000-4000-8000-000000000001';
    const { data: removeRes, error: removeErr } = await anonClient.rpc('secure_remove_member', {
      p_ledger_id: TARGET_LEDGER_ID,
      p_user_id: dummyUserId,
      p_operator_id: null,
      p_admin_pin: 'INCORRECT_PIN_999999',
    });

    if (
      removeErr ||
      (removeRes && removeRes.success === false && ['unauthorized', 'pin_locked'].includes(removeRes.error))
    ) {
      console.log('   ✅ 測試 4 通過: 未授權成員移除操作已被安全阻擋');
    } else {
      console.error('   ❌ 測試 4 失敗: 未授權移除成員未被攔截:', removeErr || removeRes);
      hasFailed = true;
    }
  } catch (e) {
    console.error('   ❌ 測試 4 拋出例外:', e);
    hasFailed = true;
  }

  // ----------------------------------------------------------------------------
  // 測試 5：第五波 LINE 通知 RPC 匿名權限攔截驗證
  // ----------------------------------------------------------------------------
  try {
    console.log('\n▶ [測試 5] 驗證 LINE 通知相關 RPC 匿名權限攔截...');
    const dummyUserId = '00000000-0000-4000-8000-000000000001';

    const { data: getLineRes, error: getLineErr } = await anonClient.rpc('get_line_notification_settings', {
      p_user_id: dummyUserId,
      p_ledger_id: TARGET_LEDGER_ID,
    });
    const { data: unbindLineRes, error: unbindLineErr } = await anonClient.rpc('unbind_line_user', {
      p_user_id: dummyUserId,
    });

    const getBlocked = Boolean(getLineErr) || (getLineRes && getLineRes.success === false);
    const unbindBlocked = Boolean(unbindLineErr) || (unbindLineRes && unbindLineRes.success === false);

    if (getBlocked && unbindBlocked) {
      console.log('   ✅ 測試 5 通過: 匿名訪客讀取或解除 LINE 綁定已被雲端安全拒絕');
    } else {
      console.error('   ❌ 測試 5 失敗: 匿名訪客未被 LINE RPC 正確阻擋:', {
        getLineErr,
        getLineRes,
        unbindLineErr,
        unbindLineRes,
      });
      hasFailed = true;
    }
  } catch (e) {
    console.error('   ❌ 測試 5 拋出例外:', e);
    hasFailed = true;
  }

  // 測試完成後確保沙盒無殘留
  if (serviceClient) {
    try {
      await serviceClient.from('transactions').delete().eq('ledger_id', TARGET_LEDGER_ID);
    } catch {}
  }

  console.log('\n====================================================');
  if (hasFailed) {
    console.error('❌ 部分 RPC 安全預存程序測試未通過，請檢查雲端資料庫綱要與權限！');
    process.exit(1);
  } else {
    console.log('🎉 所有 Supabase RPC 安全預存程序整合測試全數通過！');
    console.log('====================================================\n');
    process.exit(0);
  }
}

runRpcTests();
