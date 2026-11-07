import { useState } from 'react';
import CrudSection from './CrudSection.jsx';
import Collapsible from './Collapsible.jsx';
import ResidenceManager from './ResidenceManager.jsx';
import SchoolManager from './SchoolManager.jsx';
import StudentsAdmin from './StudentsAdmin.jsx';
import TeachersAdmin from './TeachersAdmin.jsx';
import PriestsAdmin from './PriestsAdmin.jsx';
import ServantsAdmin from './ServantsAdmin.jsx';
import WorkersAdmin from './WorkersAdmin.jsx';
import ResidentsAdmin from './ResidentsAdmin.jsx';
import MedicalTeamAdmin from './MedicalTeamAdmin.jsx';

// The Database tab organizes all the "building block" records of the platform.
// It is grouped by purpose and follows the natural setup order so a new admin
// knows what to create first.
const GROUPS = [
  { step: 1, icon: '🌍', title: 'Locations & Structure', blurb: 'Set these up first. Everything else (people, classes) links to a country and school.' },
  { step: 2, icon: '👥', title: 'People', blurb: 'Add teachers, students, priests and servants. Each links to a country/school above.' },
];

function GroupHeader({ group }) {
  return (
    <div className="flex items-start gap-3 mt-2 mb-1">
      <div className="flex items-center justify-center font-black text-sm"
        style={{ minWidth: 30, height: 30, borderRadius: 10, background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff' }}>
        {group.step}
      </div>
      <div>
        <h3 className="font-serif text-ink" style={{ fontSize: '1.15rem' }}>{group.icon} {group.title}</h3>
        <p className="text-xs" style={{ color: 'var(--muted)' }}>{group.blurb}</p>
      </div>
    </div>
  );
}

export default function DatabaseAdmin() {
  // Accordion: only one section open at a time across the whole tab.
  const [openId, setOpenId] = useState(null);
  const sec = (id) => ({ open: openId === id, onToggle: () => setOpenId(cur => (cur === id ? null : id)) });

  return (
    <div className="space-y-5">
      {/* The role-aware "what you can do here" manual is rendered by the parent
          (AdminHome → SectionGuide), so the old inline guide was removed to
          avoid showing two guides on this tab. */}

      {/* 1 — Locations & Structure */}
      <GroupHeader group={GROUPS[0]} />
      <CrudSection title="🌍 Countries" endpoint="/countries" {...sec('countries')} fields={[
        { key: 'name', label: 'Name' },
        { key: 'code', label: 'Code (GH/BI/GA)' },
        { key: 'defaultLanguage', label: 'Default language', type: 'select', options: [{ value: 'en', label: 'English' }, { value: 'fr', label: 'French' }] },
        { key: 'phoneCode', label: 'Phone code (+233)' },
      ]} />
      <ResidenceManager {...sec('residences')} />
      <SchoolManager {...sec('schools')} />

      {/* 2 — People */}
      <GroupHeader group={GROUPS[1]} />
      <Collapsible title="👩‍🏫 Teachers" countEndpoint="/people?type=Teacher" {...sec('teachers')}><TeachersAdmin /></Collapsible>
      <Collapsible title="🎒 Students" countEndpoint="/students" {...sec('students')}><StudentsAdmin /></Collapsible>
      <Collapsible title="⛪ Priests" countEndpoint="/people?isPriest=true" {...sec('priests')}><PriestsAdmin /></Collapsible>
      <Collapsible title="🙏 FLAME Servants" countEndpoint="/people?type=Servant" {...sec('servants')}><ServantsAdmin /></Collapsible>
      <Collapsible title="🧑‍🔧 Workers" countEndpoint="/people?type=Worker" {...sec('workers')}><WorkersAdmin /></Collapsible>
      <Collapsible title="🏠 Residents" countEndpoint="/people?type=Resident" {...sec('residents')}><ResidentsAdmin /></Collapsible>
      <Collapsible title="🏥 Medical Team" countEndpoint="/medical-team" {...sec('medical')}><MedicalTeamAdmin /></Collapsible>

      {/* Learning content (curriculum, values, formation) is managed on the
          Curriculum page now, not here. Daily logs live under "Log a Form". */}
    </div>
  );
}
