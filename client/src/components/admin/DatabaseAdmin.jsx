import { useState } from 'react';
import CrudSection from './CrudSection.jsx';
import Collapsible from './Collapsible.jsx';
import SchoolManager from './SchoolManager.jsx';
import StudentsAdmin from './StudentsAdmin.jsx';
import TeachersAdmin from './TeachersAdmin.jsx';
import PriestsAdmin from './PriestsAdmin.jsx';
import ServantsAdmin from './ServantsAdmin.jsx';
import WorkersAdmin from './WorkersAdmin.jsx';
import ResidentsAdmin from './ResidentsAdmin.jsx';
import MedicalTeamAdmin from './MedicalTeamAdmin.jsx';
import { PeopleScopeContext } from '../../lib/peopleScope.jsx';

// Structural records, now split into three destinations (People / Countries /
// Schools) selected by the `section` prop.
export default function DatabaseAdmin({ section = 'people' }) {
  // Accordion: only one section open at a time.
  const [openId, setOpenId] = useState(null);
  const sec = (id) => ({ open: openId === id, onToggle: () => setOpenId(cur => (cur === id ? null : id)) });
  // People scope toggle: school-bound people (teachers/workers/students) can be
  // viewed for real Schools or Education Centers. Country roles ignore this.
  const [peopleScope, setPeopleScope] = useState('school');

  // `section` picks which slice to render: 'people' | 'countries' | 'schools'.
  // Default 'people' keeps older ?tab=database links working.
  if (section === 'countries') {
    return (
      <div className="space-y-5">
        <CrudSection title="🌍 Countries" endpoint="/countries" detailBase="/country" {...sec('countries')} fields={[
          { key: 'name', label: 'Name' },
          { key: 'code', label: 'Code (GH/BI/GA)' },
          { key: 'defaultLanguage', label: 'Default language', type: 'select', options: [{ value: 'en', label: 'English' }, { value: 'fr', label: 'French' }] },
          { key: 'phoneCode', label: 'Phone code (+233)' },
        ]} />
      </div>
    );
  }

  if (section === 'schools') {
    // Standalone: this IS the Schools screen, so skip the redundant collapsible
    // "Schools ▼" header and render the list directly.
    return (
      <div className="space-y-5">
        <SchoolManager kind="school" standalone />
      </div>
    );
  }

  if (section === 'centers') {
    return (
      <div className="space-y-5">
        <SchoolManager kind="education_center" standalone />
      </div>
    );
  }

  // Default: People
  const isCtr = peopleScope === 'education_center';
  const kindQ = `&schoolKind=${peopleScope}`;
  const seg = (on) => ({
    cursor: 'pointer', border: 'none', fontWeight: 700, padding: '7px 16px', borderRadius: 999,
    background: on ? 'linear-gradient(135deg, var(--flame), var(--flame-deep))' : 'transparent',
    color: on ? '#fff' : 'var(--muted)',
  });
  return (
    <div className="space-y-5">
      {/* Scope toggle — Schools vs Education Centers (affects teachers/workers/students) */}
      <div className="glass-card p-2 fade-up flex items-center gap-2 flex-wrap" style={{ borderRadius: 999 }}>
        <span className="text-xs font-bold ml-2" style={{ color: 'var(--muted)' }}>Showing people for:</span>
        <button style={seg(!isCtr)} onClick={() => setPeopleScope('school')}>🏫 Schools</button>
        <button style={seg(isCtr)} onClick={() => setPeopleScope('education_center')}>🎓 Education Centers</button>
      </div>

      <PeopleScopeContext.Provider value={peopleScope}>
        {/* School-bound people — scoped by the toggle above */}
        <Collapsible key={`t-${peopleScope}`} title={isCtr ? '👩‍🏫 Teachers (centers)' : '👩‍🏫 Teachers (schools)'} countEndpoint={`/people?type=Teacher${kindQ}`} {...sec('teachers')}><TeachersAdmin /></Collapsible>
        <Collapsible key={`w-${peopleScope}`} title={isCtr ? '🧑‍🔧 Workers (centers)' : '🧑‍🔧 Workers (schools)'} countEndpoint={`/people?type=Worker${kindQ}`} {...sec('workers')}><WorkersAdmin /></Collapsible>
        <Collapsible key={`s-${peopleScope}`} title={isCtr ? '🎒 Learners (centers)' : '🎒 Students (schools)'} countEndpoint={`/students?schoolKind=${peopleScope}`} {...sec('students')}><StudentsAdmin /></Collapsible>
      </PeopleScopeContext.Provider>

      {/* Country-bound people — serve a whole country (any school OR center in it) */}
      <div className="text-xs font-black uppercase px-1 pt-2" style={{ color: 'var(--muted)' }}>Country-level (serve any school or center in their country)</div>
      <Collapsible title="⛪ Priests" countEndpoint="/people?isPriest=true" {...sec('priests')}><PriestsAdmin /></Collapsible>
      <Collapsible title="🏠 Residents" countEndpoint="/people?type=Resident" {...sec('residents')}><ResidentsAdmin /></Collapsible>
      <Collapsible title="🙏 FLAME Servants" countEndpoint="/people?type=Servant" {...sec('servants')}><ServantsAdmin /></Collapsible>
      <Collapsible title="🏥 Medical Team" countEndpoint="/medical-team" {...sec('medical')}><MedicalTeamAdmin /></Collapsible>
    </div>
  );
}
