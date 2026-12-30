#!/usr/bin/env node
import { spawnSync } from 'child_process';

const rawArgs = process.argv.slice(2);
const allowDirty = rawArgs.includes('--allow-dirty');
const skipTypecheck = rawArgs.includes('--skip-typecheck');

let label = '發布';
for (let i = 0; i < rawArgs.length; i += 1) {
  const arg = rawArgs[i];
  if (arg === '--label' && rawArgs[i + 1]) {
    label = rawArgs[i + 1];
    i += 1;
  } else if (arg.startsWith('--label=')) {
    const val = arg.slice('--label='.length).trim();
    if (val) label = val;
  }
}

// 1. 檢查工作目錄是否乾淨（無未提交變更）
if (!allowDirty) {
  const statusResult = spawnSync('git', ['status', '--porcelain'], {
    encoding: 'utf-8',
    env: process.env,
  });

  if (statusResult.status !== 0) {
    console.error(`❌ 無法執行 git status 檢查，已中止${label}。`);
    if (statusResult.stderr) console.error(statusResult.stderr.trim());
    process.exit(statusResult.status ?? 1);
  }

  const statusOutput = (statusResult.stdout || '').trim();
  if (statusOutput) {
    console.error(`❌ 偵測到工作目錄尚有未提交的變更，已中止${label}！`);
    console.error('');
    console.error(statusOutput);
    console.error('');
    console.error('💡 請先確認並提交（git commit）或還原異常修改後再發布；若為刻意測試臨時發布，可加上 --allow-dirty 略過。');
    process.exit(1);
  }

  console.log('✅ 工作目錄乾淨（無未提交變更）。');
}

// 2. 檢查 TypeScript 型別（tsc --noEmit）
if (!skipTypecheck) {
  console.log('🔍 執行發布前 TypeScript 型別檢查 (tsc --noEmit)...');
  const typecheckResult = spawnSync('npx', ['tsc', '--noEmit'], {
    stdio: 'inherit',
    env: process.env,
  });

  if (typecheckResult.status !== 0) {
    console.error(`❌ 型別檢查未通過，已中止${label}，請先修復上述錯誤後再發布！`);
    process.exit(typecheckResult.status ?? 1);
  }

  console.log('✅ 型別檢查通過！');
}
