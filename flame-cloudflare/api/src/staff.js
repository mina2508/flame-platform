// Shared SQL predicates (alias p = Person, ?1 = schoolId) for a school's staff.
export const STAFF_TEACHER_WHERE = `(
     (p.schoolId = ?1 AND (p.position = 'Teacher' OR p.assignedRole = 'Teacher'))
  OR p.id IN (SELECT personId FROM PersonSchool WHERE schoolId = ?1)
  OR p.id IN (SELECT cst.teacherId FROM ClassSubjectTeacher cst JOIN ClassSubject cs ON cs.id = cst.classSubjectId JOIN ClassLevel cl ON cl.id = cs.classId WHERE cl.schoolId = ?1)
  OR p.id IN (SELECT ct.teacherId FROM ClassTeacher ct JOIN ClassLevel cl ON cl.id = ct.classId WHERE cl.schoolId = ?1)
  OR p.id IN (SELECT teacherId FROM ClassLevel WHERE schoolId = ?1 AND teacherId IS NOT NULL))`;
export const STAFF_WORKER_WHERE = "(p.schoolId = ?1 AND p.position IN ('Worker','Servant','Other') AND IFNULL(p.assignedRole,'') <> 'Teacher')";
export const STAFF_ALL_WHERE = '(p.schoolId = ?1 OR p.id IN (SELECT personId FROM PersonSchool WHERE schoolId = ?1))';
