/*
  Leitura de alunos (members): mapeamento de linha e consultas por academia/id.
*/

const { sbFetch, sbFetchPaginado } = require('./db-core');

function mapMember(row) {
  if (!row) return null;
  return {
    id: row.id,
    academyId: row.academy_id,
    name: row.name,
    email: row.email,
    phone: row.phone || '',
    plan: row.plan,
    status: row.status,
    accessibilityNeeds: row.accessibility_needs || 'Nenhuma informada',
    planEndDate: row.plan_end_date ? String(row.plan_end_date).slice(0, 10) : null,
    createdAt: row.created_at
  };
}

async function getMembers(academyId, query = '') {
  const filters = ['order=created_at.desc'];
  if (academyId) filters.push(`academy_id=eq.${encodeURIComponent(academyId)}`);
  const queryLimpa = String(query || '').replace(/[,()*]/g, '').trim();
  if (queryLimpa) {
    const q = encodeURIComponent(`*${queryLimpa}*`);
    filters.push(`or=(name.ilike.${q},email.ilike.${q})`);
  }
  const rows = await sbFetchPaginado('members', { query: filters.join('&') });
  return (rows || []).map(mapMember);
}

async function getMemberById(id) {
  const row = await sbFetch('members', { query: `id=eq.${encodeURIComponent(id)}&limit=1`, single: true });
  return mapMember(row);
}

module.exports = { mapMember, getMembers, getMemberById };
