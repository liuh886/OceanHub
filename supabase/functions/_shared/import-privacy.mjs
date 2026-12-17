// Shared with the file picker. Reject local registers before a network request,
// then repeat the check at the trusted boundary. Never echo sensitive values.
export function intakeIssues(bundle) {
  const issue = (table, index, ref, field, message) => ({ table, index, ref, field, message });
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle) ||
    !['opportunities', 'countries', 'sources', 'organizations', 'presence', 'intel'].some(k => k in bundle)) {
    return [issue('bundle', null, null, null, '请选择 OceanHub 标准资料包，不能直接上传本地登记表。')];
  }
  const errors = [];
  const sensitive = /^(path|local_?path|primary_?contact|latest_?baseline|contact_?(email|phone)|raw_?file|attachments?)$/i;
  const privateText = /(?:\b[a-z]:[\\/](?!\/)|file:\/\/|\\\\[^\\\s]+\\|\/(?:home|Users)\/|[\w.+-]+@[\w.-]+\.\w{2,})/i;
  const message = '检测到本机路径或个人联系信息，请在来源工具脱敏后重新导出。';
  function containsPrivate(value,depth=0) {
    if (depth > 16) return true;
    if (typeof value === 'string') return privateText.test(value);
    if (!value || typeof value !== 'object') return false;
    return Object.entries(value).some(([key, child]) =>
      sensitive.test(key) || privateText.test(key) || containsPrivate(child,depth+1));
  }
  for (const [table, rows] of Object.entries(bundle)) {
    if (!['opportunities','countries','sources','organizations','presence','intel'].includes(table)) {
      if (sensitive.test(table) || privateText.test(table) || containsPrivate(rows))
        errors.push(issue('bundle',null,null,null,message));
      continue;
    }
    if (!Array.isArray(rows)) errors.push(issue(table,null,null,null,'应为数组。'));
    if (!Array.isArray(rows)) continue;
    rows.forEach((row, index) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        errors.push(issue(table,index,null,null,'应为对象。'));return;
      }
      const ref = typeof row.publicRef==='string' && /^OH-OPP-\d{4}-\d{4}$/.test(row.publicRef) ? row.publicRef : null;
      for (const [field, value] of Object.entries(row)) {
        if (sensitive.test(field) || privateText.test(field) || containsPrivate(value)) {
          errors.push(issue(table, index, ref, privateText.test(field)?null:field, message));
          break;
        }
      }
      if (table === 'opportunities' && row.clearFields !== undefined && (!Array.isArray(row.clearFields) ||
        row.clearFields.some(key => typeof key !== 'string' || !clearable.has(key) ||
          !(key in row) || (row[key] !== null && !(Array.isArray(row[key]) && !row[key].length))))) {
        errors.push(issue(table,index,ref,'clearFields','清空字段须列出可选字段名，并将其值显式设为 null 或空数组。'));
      }
    });
  }
  return errors;
}
const clearable = new Set(['summary','offshoreArea','locationNote','lat','lon','valueAmount','valueCurrency',
  'valueUsdEst','fxRateDate','sizeTier','deadlineAt','deadlineTimezone','publishedAt','serviceTypes','organizations',
  'sourceUrl','parseConfidence']);
