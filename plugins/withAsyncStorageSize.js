const { withGradleProperties } = require('@expo/config-plugins');

/**
 * Expo Config Plugin: 擴大 Android AsyncStorage 底層 SQLite 儲存容量上限
 * 預設僅 6 MB，多帳本與長交易歷史極易觸發 SQLITE_FULL (code 13)，預設擴容至 50 MB。
 */
function withAsyncStorageSize(config, props = {}) {
  const sizeInMB = Number(props?.sizeInMB) > 0 ? Math.trunc(Number(props.sizeInMB)) : 50;

  return withGradleProperties(config, (config) => {
    config.modResults = (config.modResults || []).filter(
      (item) => !(item.type === 'property' && item.key === 'AsyncStorage_db_size_in_MB')
    );
    config.modResults.push({
      type: 'property',
      key: 'AsyncStorage_db_size_in_MB',
      value: String(sizeInMB),
    });
    return config;
  });
}

module.exports = withAsyncStorageSize;
