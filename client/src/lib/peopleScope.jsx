import { createContext, useContext } from 'react';

// Which institution kind the People section is currently scoped to:
//   'school'            → people/students at real schools
//   'education_center'  → people/learners at education centers
// Country-bound roles (priests/residents/servants) ignore this.
export const PeopleScopeContext = createContext('school');
export const usePeopleScope = () => useContext(PeopleScopeContext);

// Append the schoolKind filter to a URLSearchParams when a scope is active.
export function withScope(params, scope) {
  if (scope === 'school' || scope === 'education_center') params.append('schoolKind', scope);
  return params;
}
