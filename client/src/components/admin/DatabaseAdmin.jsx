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

// Structural records, now split into three destinations (People / Countries /
// Schools) selected by the `section` prop.
export default function DatabaseAdmin({ section = 'people' }) {
  // Accordion: only one section open at a time.
  const [openId, setOpenId] = useState(null);
  const sec = (id) => ({ open: openId === id, onToggle: () => setOpenId(cur => (cur === id ? null : id)) });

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
        <ResidenceManager {...sec('residences')} />
      </div>
    );
  }

  if (section === 'schools') {
    return (
      <div className="space-y-5">
        <SchoolManager {...sec('schools')} kind="school" />
      </div>
    );
  }

  if (section === 'centers') {
    return (
      <div className="space-y-5">
        <SchoolManager {...sec('centers')} kind="education_center" />
      </div>
    );
  }

  // Default: People
  return (
    <div className="space-y-5">
      <Collapsible title="👩‍🏫 Teachers" countEndpoint="/people?type=Teacher" {...sec('teachers')}><TeachersAdmin /></Collapsible>
      <Collapsible title="🎒 Students" countEndpoint="/students" {...sec('students')}><StudentsAdmin /></Collapsible>
      <Collapsible title="⛪ Priests" countEndpoint="/people?isPriest=true" {...sec('priests')}><PriestsAdmin /></Collapsible>
      <Collapsible title="🙏 FLAME Servants" countEndpoint="/people?type=Servant" {...sec('servants')}><ServantsAdmin /></Collapsible>
      <Collapsible title="🧑‍🔧 Workers" countEndpoint="/people?type=Worker" {...sec('workers')}><WorkersAdmin /></Collapsible>
      <Collapsible title="🏠 Residents" countEndpoint="/people?type=Resident" {...sec('residents')}><ResidentsAdmin /></Collapsible>
      <Collapsible title="🏥 Medical Team" countEndpoint="/medical-team" {...sec('medical')}><MedicalTeamAdmin /></Collapsible>
    </div>
  );
}
