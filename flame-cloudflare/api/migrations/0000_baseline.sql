-- FLAME D1 schema baseline (flame-db), exported from production sqlite_master on 2026-12-12.
-- Reference snapshot of the live structure. Excludes _bak_* and _cf_* tables.
-- To rebuild an empty database: wrangler d1 execute <db> --file migrations/0000_baseline.sql
-- Later schema changes should be added as numbered files (0001_*.sql, ...) and applied in order.

CREATE TABLE IF NOT EXISTS Activity (
  id TEXT PRIMARY KEY, caption TEXT, activityDate TEXT,
  scope TEXT NOT NULL DEFAULT 'school', summary TEXT, schoolId TEXT,
  imageUrl TEXT, localPath TEXT, createdAt TEXT DEFAULT (datetime('now')),
  title TEXT, public INTEGER NOT NULL DEFAULT 1, countryId TEXT);

CREATE TABLE IF NOT EXISTS ActivityImage (
  id TEXT PRIMARY KEY, activityId TEXT NOT NULL, fileUrl TEXT NOT NULL,
  "order" INTEGER NOT NULL DEFAULT 0, createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS Application (
  id TEXT PRIMARY KEY, "values" TEXT NOT NULL DEFAULT '{}',
  submittedAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS AttendanceRecord (
  id TEXT PRIMARY KEY, sessionId TEXT NOT NULL, studentId TEXT NOT NULL,
  status TEXT NOT NULL, reason TEXT, reasonText TEXT,
  UNIQUE(sessionId, studentId));

CREATE TABLE IF NOT EXISTS AttendanceSession (
  id TEXT PRIMARY KEY, schoolId TEXT NOT NULL, classId TEXT NOT NULL,
  timetableRowId TEXT, period INTEGER, subject TEXT, teacherId TEXT,
  sessionDate TEXT NOT NULL, submittedById TEXT, submittedAt TEXT,
  locked INTEGER DEFAULT 1, createdAt TEXT, sessionNo INTEGER, semesterId TEXT,
  UNIQUE(classId, period, sessionDate));

CREATE TABLE IF NOT EXISTS ClassLevel (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, stage TEXT,
  "order" INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  schoolId TEXT, teacherId TEXT, createdAt TEXT DEFAULT (datetime('now')),
  timeSlot TEXT, schedule TEXT, level INTEGER, levelId TEXT, courseId TEXT,
  gradeScaleMax REAL, gradePassMark REAL, curriculumId TEXT);

CREATE TABLE IF NOT EXISTS ClassSubject (
  id TEXT PRIMARY KEY, classId TEXT NOT NULL, subjectId TEXT NOT NULL,
  passThreshold REAL, affectsPromotion INTEGER, weight REAL, letterBands TEXT,
  createdAt TEXT DEFAULT (datetime('now')), weightMode TEXT DEFAULT 'percent',
  scaleType TEXT, maxScore REAL, curriculumId TEXT, semesterId TEXT, schoolYearId TEXT);

CREATE TABLE IF NOT EXISTS ClassSubjectTeacher (
  id TEXT PRIMARY KEY, classSubjectId TEXT NOT NULL, teacherId TEXT NOT NULL,
  createdAt TEXT DEFAULT (datetime('now')), UNIQUE(classSubjectId, teacherId));

CREATE TABLE IF NOT EXISTS ClassTeacher (
  id TEXT PRIMARY KEY, classId TEXT NOT NULL, teacherId TEXT NOT NULL,
  createdAt TEXT, UNIQUE(classId, teacherId));

CREATE TABLE IF NOT EXISTS Country (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, code TEXT,
  active INTEGER NOT NULL DEFAULT 1, createdAt TEXT DEFAULT (datetime('now')),
  defaultLanguage TEXT DEFAULT 'en', phoneCode TEXT);

CREATE TABLE IF NOT EXISTS Course (
  id TEXT PRIMARY KEY, schoolId TEXT NOT NULL, name TEXT NOT NULL,
  "order" INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  createdAt TEXT DEFAULT (datetime('now')), gradeScaleMax REAL, gradePassMark REAL);

CREATE TABLE IF NOT EXISTS Curriculum (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT, language TEXT,
  fileUrl TEXT, createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS CurriculumClass (
  curriculumId TEXT NOT NULL, classId TEXT NOT NULL, PRIMARY KEY (curriculumId, classId));

CREATE TABLE IF NOT EXISTS CurriculumSchool (
  curriculumId TEXT NOT NULL, schoolId TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'expected', PRIMARY KEY (curriculumId, schoolId));

CREATE TABLE IF NOT EXISTS Enrollment (
  id TEXT PRIMARY KEY, studentId TEXT NOT NULL, schoolYearId TEXT NOT NULL,
  classId TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'in_progress',
  accumulativePct REAL, promotedToClassId TEXT, blockedBy TEXT, decidedBy TEXT,
  decidedAt TEXT, note TEXT, createdAt TEXT DEFAULT (datetime('now')),
  UNIQUE(studentId, schoolYearId));

CREATE TABLE IF NOT EXISTS FormAnswer (
  id TEXT PRIMARY KEY, submissionId TEXT NOT NULL, questionId TEXT NOT NULL,
  questionLabel TEXT, answer TEXT, createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS FormField (
  id TEXT PRIMARY KEY, label TEXT NOT NULL, key TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL DEFAULT 'text', options TEXT,
  required INTEGER NOT NULL DEFAULT 0, "order" INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS FormPhoto (
  id TEXT PRIMARY KEY, submissionId TEXT NOT NULL, fileUrl TEXT NOT NULL,
  createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS FormQuestion (
  id TEXT PRIMARY KEY, formType TEXT NOT NULL, label TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'yesno', options TEXT,
  "order" INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  optional INTEGER NOT NULL DEFAULT 0, createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS FormSubmission (
  id TEXT PRIMARY KEY, formType TEXT NOT NULL, schoolId TEXT NOT NULL,
  classId TEXT, teacherId TEXT, presenter TEXT, valueId TEXT, topic TEXT,
  title TEXT, description TEXT, numAttended INTEGER, sessionDate TEXT NOT NULL,
  loggedById TEXT, createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS Formation (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT, fileUrl TEXT,
  createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS FormationSchool (
  formationId TEXT NOT NULL, schoolId TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'expected', PRIMARY KEY (formationId, schoolId));

CREATE TABLE IF NOT EXISTS GradeComponent (
  id TEXT PRIMARY KEY, classSubjectId TEXT NOT NULL, name TEXT NOT NULL,
  weight REAL NOT NULL DEFAULT 0, maxScore REAL NOT NULL DEFAULT 100,
  entryMode TEXT NOT NULL DEFAULT 'average', bestN INTEGER,
  "order" INTEGER NOT NULL DEFAULT 0, createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS Holiday (
  id TEXT PRIMARY KEY, countryId TEXT NOT NULL, startDate TEXT NOT NULL,
  endDate TEXT NOT NULL, label TEXT, createdAt TEXT);

CREATE TABLE IF NOT EXISTS Level (
  id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, label TEXT,
  active INTEGER NOT NULL DEFAULT 1, createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS LogType (
  id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, label TEXT NOT NULL,
  icon TEXT, expectedPerWorkingDay INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS Mark (
  id TEXT PRIMARY KEY, schoolId TEXT NOT NULL, classId TEXT NOT NULL,
  classSubjectId TEXT NOT NULL, studentId TEXT NOT NULL, semesterId TEXT NOT NULL,
  score REAL, pct REAL, letter TEXT, passed INTEGER, enteredById TEXT, enteredAt TEXT,
  UNIQUE(studentId, classSubjectId, semesterId));

CREATE TABLE IF NOT EXISTS MarkItem (
  id TEXT PRIMARY KEY, componentId TEXT NOT NULL, studentId TEXT NOT NULL,
  semesterId TEXT NOT NULL, label TEXT, score REAL, enteredById TEXT,
  enteredAt TEXT, createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS MedicalTeamMember (
  id TEXT PRIMARY KEY, fullName TEXT NOT NULL, specialty TEXT, contact TEXT,
  email TEXT, available INTEGER NOT NULL DEFAULT 1,
  createdAt TEXT DEFAULT (datetime('now')), birthdate TEXT);

CREATE TABLE IF NOT EXISTS MinistryRule (
  id TEXT PRIMARY KEY, countryId TEXT, level TEXT, subject TEXT,
  minPeriods INTEGER, periodLengthMin INTEGER, schoolStart TEXT, schoolEnd TEXT);

CREATE TABLE IF NOT EXISTS MiscEntry (
  id TEXT PRIMARY KEY, category TEXT NOT NULL, label TEXT NOT NULL,
  value TEXT, notes TEXT, createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS Mission (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'other',
  status TEXT NOT NULL DEFAULT 'expected', startDate TEXT, endDate TEXT,
  summary TEXT, numPeople INTEGER, durationDays INTEGER,
  anonymousCount INTEGER NOT NULL DEFAULT 0, createdAt TEXT DEFAULT (datetime('now')),
  invalidRange INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS MissionCountry (
  id TEXT PRIMARY KEY, missionId TEXT NOT NULL, countryId TEXT NOT NULL,
  startDate TEXT, endDate TEXT);

CREATE TABLE IF NOT EXISTS MissionLog (
  id TEXT PRIMARY KEY, logTypeId TEXT NOT NULL, schoolId TEXT NOT NULL,
  responsiblePersonId TEXT, logDate TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', notes TEXT,
  showOnDashboard INTEGER NOT NULL DEFAULT 1, createdById TEXT,
  createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS MissionLogAttachment (
  id TEXT PRIMARY KEY, logId TEXT NOT NULL, fileUrl TEXT NOT NULL,
  fileName TEXT, mimeType TEXT, sortOrder INTEGER DEFAULT 0);

CREATE TABLE IF NOT EXISTS MissionMedical (
  missionId TEXT NOT NULL, memberId TEXT NOT NULL, PRIMARY KEY (missionId, memberId));

CREATE TABLE IF NOT EXISTS MissionParticipantLog (
  id TEXT PRIMARY KEY, missionId TEXT NOT NULL, personId TEXT NOT NULL,
  userId TEXT, summary TEXT, createdAt TEXT, updatedAt TEXT, lockAt TEXT);

CREATE TABLE IF NOT EXISTS MissionPerson (
  missionId TEXT NOT NULL, personId TEXT NOT NULL, PRIMARY KEY (missionId, personId));

CREATE TABLE IF NOT EXISTS MissionSchool (
  missionId TEXT NOT NULL, schoolId TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'expected', note TEXT,
  PRIMARY KEY (missionId, schoolId));

CREATE TABLE IF NOT EXISTS MonthlyGrade (
  id TEXT PRIMARY KEY, schoolId TEXT NOT NULL, classId TEXT NOT NULL,
  studentId TEXT NOT NULL, period TEXT NOT NULL, score REAL, passed INTEGER,
  enteredById TEXT, enteredAt TEXT, UNIQUE(studentId, period));

CREATE TABLE IF NOT EXISTS MorningAssembly (
  id TEXT PRIMARY KEY, schoolId TEXT, date TEXT,
  openingPrayer TEXT, openingPrayerFile TEXT,
  physicalExercise TEXT, physicalExerciseFile TEXT,
  radio TEXT, radioFile TEXT, nationalAnthem TEXT, nationalAnthemFile TEXT,
  inspection TEXT, inspectionFile TEXT, announcement TEXT, announcementFile TEXT,
  createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS NewsImage (
  id TEXT PRIMARY KEY, newsId TEXT NOT NULL, fileUrl TEXT NOT NULL,
  "order" INTEGER NOT NULL DEFAULT 0, createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS NewsPost (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT, postDate TEXT,
  imageUrl TEXT, localPath TEXT, createdAt TEXT DEFAULT (datetime('now')),
  country TEXT, language TEXT, status TEXT NOT NULL DEFAULT 'published',
  sourceType TEXT, sourceId TEXT, countryId TEXT, schoolId TEXT,
  isPublic INTEGER NOT NULL DEFAULT 1);

CREATE TABLE IF NOT EXISTS PasswordReset (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, token TEXT NOT NULL,
  expiresAt TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS Person (
  id TEXT PRIMARY KEY, fullName TEXT NOT NULL, birthdate TEXT, nationality TEXT,
  position TEXT, contact TEXT, email TEXT, isPriest INTEGER NOT NULL DEFAULT 0,
  available INTEGER NOT NULL DEFAULT 1, dob TEXT, schoolId TEXT,
  residenceId TEXT, priestCountryId TEXT, createdAt TEXT DEFAULT (datetime('now')),
  jobDescription TEXT, assignedRole TEXT, joinDate TEXT,
  teacherLeftAt TEXT, principalLeftAt TEXT);

CREATE TABLE IF NOT EXISTS PersonCountry (
  personId TEXT NOT NULL, countryId TEXT NOT NULL, PRIMARY KEY (personId, countryId));

CREATE TABLE IF NOT EXISTS PersonSchool (
  id TEXT PRIMARY KEY, personId TEXT NOT NULL, schoolId TEXT NOT NULL,
  createdAt TEXT, UNIQUE(personId, schoolId));

CREATE TABLE IF NOT EXISTS RateLimit (
  key TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0, windowStart INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS Remediation (
  id TEXT PRIMARY KEY, studentId TEXT NOT NULL, schoolId TEXT NOT NULL,
  schoolYearId TEXT NOT NULL, fromClassId TEXT NOT NULL, classSubjectId TEXT NOT NULL,
  subjectName TEXT, kind TEXT NOT NULL, startDate TEXT, endDate TEXT, teacherId TEXT,
  maxScore REAL NOT NULL DEFAULT 100, passMark REAL NOT NULL DEFAULT 50,
  score REAL, passed INTEGER, status TEXT NOT NULL DEFAULT 'open', note TEXT,
  enteredById TEXT, enteredAt TEXT, createdById TEXT, createdAt TEXT);

CREATE TABLE IF NOT EXISTS RemovedEntity (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT, removedAt TEXT);

CREATE TABLE IF NOT EXISTS RoleChange (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, personId TEXT, name TEXT,
  role TEXT NOT NULL, action TEXT NOT NULL, schoolIds TEXT, countryIds TEXT,
  details TEXT, byUserId TEXT, createdAt TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS School (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT, address TEXT, phone TEXT,
  email TEXT, country TEXT, countryId TEXT, region TEXT,
  workingDays TEXT NOT NULL DEFAULT '1,2,3,4,5',
  latitude REAL, longitude REAL, active INTEGER NOT NULL DEFAULT 1,
  createdAt TEXT DEFAULT (datetime('now')),
  kind TEXT DEFAULT 'school', gradeScaleMax REAL DEFAULT 20, gradePassMark REAL DEFAULT 10);

CREATE TABLE IF NOT EXISTS SchoolYear (
  id TEXT PRIMARY KEY, schoolId TEXT NOT NULL, name TEXT NOT NULL,
  startDate TEXT, endDate TEXT, active INTEGER NOT NULL DEFAULT 1,
  createdAt TEXT DEFAULT (datetime('now')), promotedAt TEXT);

CREATE TABLE IF NOT EXISTS Semester (
  id TEXT PRIMARY KEY, schoolYearId TEXT NOT NULL, name TEXT NOT NULL,
  "order" INTEGER NOT NULL DEFAULT 1, startDate TEXT, endDate TEXT,
  createdAt TEXT DEFAULT (datetime('now')), finalizedAt TEXT, finalizedById TEXT);

CREATE TABLE IF NOT EXISTS Setting (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS Student (
  id TEXT PRIMARY KEY, fullName TEXT NOT NULL, birthday TEXT, phone TEXT,
  fatherName TEXT, fatherContact TEXT, motherName TEXT, motherContact TEXT,
  classId TEXT, createdAt TEXT DEFAULT (datetime('now')),
  gender TEXT, active INTEGER DEFAULT 1, enrolledDate TEXT, withdrawnDate TEXT,
  withdrawnReason TEXT, courseTeacherId TEXT);

CREATE TABLE IF NOT EXISTS StudentBackground (
  studentId TEXT PRIMARY KEY, previousSchool TEXT, previousLevel TEXT,
  previousYear TEXT, previousGrades TEXT, documents TEXT, firstImpression TEXT,
  updatedById TEXT, updatedAt TEXT,
  totalGradeType TEXT, totalGrade TEXT, totalGradeMax REAL);

CREATE TABLE IF NOT EXISTS Subject (
  id TEXT PRIMARY KEY, schoolId TEXT NOT NULL, name TEXT NOT NULL,
  scaleType TEXT NOT NULL DEFAULT 'percent', maxScore REAL DEFAULT 100,
  passThreshold REAL DEFAULT 50, letterBands TEXT,
  affectsPromotion INTEGER NOT NULL DEFAULT 1, weight REAL NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1, createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS Subscription (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, kind TEXT NOT NULL, targetId TEXT,
  frequency TEXT DEFAULT 'weekly', active INTEGER NOT NULL DEFAULT 1,
  createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS TaskRecord (
  id TEXT PRIMARY KEY, missionLogId TEXT NOT NULL, question TEXT NOT NULL,
  performed INTEGER NOT NULL DEFAULT 0, responsible TEXT, recordedDate TEXT);

CREATE TABLE IF NOT EXISTS TeacherFlag (
  personId TEXT NOT NULL, flag TEXT NOT NULL, PRIMARY KEY (personId, flag));

CREATE TABLE IF NOT EXISTS TeamMemberAttendance (
  id TEXT PRIMARY KEY, personId TEXT NOT NULL, attDate TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'present', note TEXT, recordedById TEXT,
  recordedAt TEXT DEFAULT (datetime('now')), correctedById TEXT, correctedAt TEXT);

CREATE TABLE IF NOT EXISTS Timetable (
  id TEXT PRIMARY KEY, schoolId TEXT NOT NULL, schoolYearId TEXT,
  version INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1,
  createdAt TEXT DEFAULT (datetime('now')), classId TEXT, kind TEXT, semesterId TEXT);

CREATE TABLE IF NOT EXISTS TimetableRow (
  id TEXT PRIMARY KEY, timetableId TEXT NOT NULL, classId TEXT, className TEXT,
  day INTEGER, period INTEGER, startTime TEXT, endTime TEXT, subject TEXT,
  teacherId TEXT, teacherName TEXT, addedAt TEXT);

CREATE TABLE IF NOT EXISTS TimetableRowHistory (
  id TEXT PRIMARY KEY, timetableId TEXT NOT NULL, rowId TEXT, schoolId TEXT,
  classId TEXT, className TEXT, day INTEGER, period INTEGER, subject TEXT,
  teacherId TEXT, teacherName TEXT, reason TEXT, replacedByUserId TEXT,
  addedAt TEXT, archivedAt TEXT);

CREATE TABLE IF NOT EXISTS User (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  passwordHash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'reviewer',
  createdAt TEXT DEFAULT (datetime('now')),
  username TEXT, phone TEXT, active INTEGER NOT NULL DEFAULT 1,
  mustChangePassword INTEGER NOT NULL DEFAULT 0, personId TEXT,
  emailVerified INTEGER NOT NULL DEFAULT 0, emailVerifyCode TEXT,
  emailVerifyToken TEXT, emailVerifyExpires TEXT,
  subscriptionsBlocked INTEGER NOT NULL DEFAULT 0,
  coordinator INTEGER NOT NULL DEFAULT 0, passwordChangedAt TEXT);

CREATE TABLE IF NOT EXISTS UserCountry (
  userId TEXT NOT NULL, countryId TEXT NOT NULL, PRIMARY KEY (userId, countryId));

CREATE TABLE IF NOT EXISTS UserSchool (
  userId TEXT NOT NULL, schoolId TEXT NOT NULL, PRIMARY KEY (userId, schoolId));

CREATE TABLE IF NOT EXISTS ValueOption (
  id TEXT PRIMARY KEY, label TEXT NOT NULL,
  "order" INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);

CREATE TABLE IF NOT EXISTS ValuesClass (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT, language TEXT,
  fileUrl TEXT, createdAt TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS ValuesClassClass (
  valuesClassId TEXT NOT NULL, classId TEXT NOT NULL, PRIMARY KEY (valuesClassId, classId));

CREATE TABLE IF NOT EXISTS ValuesClassSchool (
  valuesClassId TEXT NOT NULL, schoolId TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'expected', PRIMARY KEY (valuesClassId, schoolId));

-- Indexes
CREATE INDEX IF NOT EXISTS idx_activity_country_date ON Activity(countryId, activityDate DESC);
CREATE INDEX IF NOT EXISTS idx_activity_date ON Activity(activityDate);
CREATE INDEX IF NOT EXISTS idx_activity_school_date ON Activity(schoolId, activityDate DESC);
CREATE INDEX IF NOT EXISTS idx_actimg_act ON ActivityImage(activityId);
CREATE INDEX IF NOT EXISTS idx_application_submitted ON Application(submittedAt);
CREATE INDEX IF NOT EXISTS idx_attrec_session ON AttendanceRecord(sessionId);
CREATE INDEX IF NOT EXISTS idx_attrec_student ON AttendanceRecord(studentId);
CREATE INDEX IF NOT EXISTS idx_attsession_class ON AttendanceSession(classId, sessionDate);
CREATE INDEX IF NOT EXISTS idx_attsession_school ON AttendanceSession(schoolId, sessionDate);
CREATE UNIQUE INDEX IF NOT EXISTS uq_att_center_session_t ON AttendanceSession(classId, sessionDate, sessionNo, COALESCE(teacherId, '')) WHERE sessionNo IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_att_school_day ON AttendanceSession(classId, sessionDate) WHERE sessionNo IS NULL AND period IS NULL;
CREATE INDEX IF NOT EXISTS idx_class_course ON ClassLevel(courseId);
CREATE INDEX IF NOT EXISTS idx_class_school ON ClassLevel(schoolId);
CREATE INDEX IF NOT EXISTS idx_class_school_active ON ClassLevel(schoolId, active, "order");
CREATE UNIQUE INDEX IF NOT EXISTS idx_classlevel_school_level ON ClassLevel(schoolId, levelId);
CREATE INDEX IF NOT EXISTS idx_classsubject_class ON ClassSubject(classId);
CREATE INDEX IF NOT EXISTS idx_classsubject_sem ON ClassSubject(semesterId);
CREATE INDEX IF NOT EXISTS idx_classsubject_subject ON ClassSubject(subjectId);
CREATE UNIQUE INDEX IF NOT EXISTS uq_classsubject_scope ON ClassSubject(classId, subjectId, IFNULL(semesterId,''), IFNULL(schoolYearId,''));
CREATE INDEX IF NOT EXISTS idx_cst_cs ON ClassSubjectTeacher(classSubjectId);
CREATE INDEX IF NOT EXISTS idx_cst_teacher ON ClassSubjectTeacher(teacherId);
CREATE INDEX IF NOT EXISTS idx_classteacher_class ON ClassTeacher(classId);
CREATE INDEX IF NOT EXISTS idx_classteacher_teacher ON ClassTeacher(teacherId);
CREATE INDEX IF NOT EXISTS idx_course_school ON Course(schoolId);
CREATE INDEX IF NOT EXISTS idx_enroll_student ON Enrollment(studentId);
CREATE INDEX IF NOT EXISTS idx_enroll_year ON Enrollment(schoolYearId);
CREATE INDEX IF NOT EXISTS idx_fa_sub ON FormAnswer(submissionId);
CREATE INDEX IF NOT EXISTS idx_fp_sub ON FormPhoto(submissionId);
CREATE INDEX IF NOT EXISTS idx_formq_type ON FormQuestion(formType);
CREATE INDEX IF NOT EXISTS idx_fs_class ON FormSubmission(classId);
CREATE INDEX IF NOT EXISTS idx_fs_date ON FormSubmission(sessionDate);
CREATE INDEX IF NOT EXISTS idx_fs_logger_date ON FormSubmission(loggedById, sessionDate);
CREATE INDEX IF NOT EXISTS idx_fs_school ON FormSubmission(schoolId);
CREATE INDEX IF NOT EXISTS idx_fs_school_type_date ON FormSubmission(schoolId, formType, sessionDate);
CREATE INDEX IF NOT EXISTS idx_fs_type ON FormSubmission(formType);
CREATE INDEX IF NOT EXISTS idx_gc_cs ON GradeComponent(classSubjectId);
CREATE INDEX IF NOT EXISTS idx_holiday_country ON Holiday(countryId);
CREATE UNIQUE INDEX IF NOT EXISTS idx_level_ordinal ON Level(ordinal);
CREATE INDEX IF NOT EXISTS idx_mark_class ON Mark(classId, semesterId);
CREATE INDEX IF NOT EXISTS idx_mark_semester ON Mark(semesterId);
CREATE INDEX IF NOT EXISTS idx_mark_student ON Mark(studentId);
CREATE INDEX IF NOT EXISTS idx_markitem_comp ON MarkItem(componentId, semesterId);
CREATE INDEX IF NOT EXISTS idx_markitem_student ON MarkItem(studentId, semesterId);
CREATE INDEX IF NOT EXISTS idx_mission_start ON Mission(startDate);
CREATE INDEX IF NOT EXISTS idx_log_date ON MissionLog(logDate);
CREATE INDEX IF NOT EXISTS idx_log_school ON MissionLog(schoolId);
CREATE INDEX IF NOT EXISTS idx_log_type ON MissionLog(logTypeId);
CREATE INDEX IF NOT EXISTS idx_mplog_attach ON MissionLogAttachment(logId);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mplog_mission_person ON MissionParticipantLog(missionId, personId);
CREATE INDEX IF NOT EXISTS idx_missionschool_school ON MissionSchool(schoolId);
CREATE INDEX IF NOT EXISTS idx_mgrade_class ON MonthlyGrade(classId, period);
CREATE INDEX IF NOT EXISTS idx_mgrade_school ON MonthlyGrade(schoolId, period);
CREATE INDEX IF NOT EXISTS idx_mgrade_student ON MonthlyGrade(studentId);
CREATE INDEX IF NOT EXISTS idx_newsimg_news ON NewsImage(newsId);
CREATE INDEX IF NOT EXISTS idx_news_country_date ON NewsPost(countryId, postDate DESC);
CREATE INDEX IF NOT EXISTS idx_news_school_date ON NewsPost(schoolId, postDate DESC);
CREATE INDEX IF NOT EXISTS idx_news_status_date ON NewsPost(status, postDate DESC);
CREATE INDEX IF NOT EXISTS idx_pwreset_token ON PasswordReset(token);
CREATE INDEX IF NOT EXISTS idx_person_name ON Person(fullName);
CREATE INDEX IF NOT EXISTS idx_person_position_name ON Person(position, fullName);
CREATE INDEX IF NOT EXISTS idx_person_priest_country ON Person(isPriest, priestCountryId);
CREATE INDEX IF NOT EXISTS idx_person_school ON Person(schoolId);
CREATE INDEX IF NOT EXISTS idx_school_country ON School(countryId);
CREATE INDEX IF NOT EXISTS idx_school_kind_name ON School(kind, name);
CREATE INDEX IF NOT EXISTS idx_schoolyear_school ON SchoolYear(schoolId);
CREATE INDEX IF NOT EXISTS idx_semester_year ON Semester(schoolYearId);
CREATE INDEX IF NOT EXISTS idx_student_active_name ON Student(active, fullName);
CREATE INDEX IF NOT EXISTS idx_student_class ON Student(classId);
CREATE INDEX IF NOT EXISTS idx_student_name ON Student(fullName);
CREATE INDEX IF NOT EXISTS idx_subject_school ON Subject(schoolId);
CREATE INDEX IF NOT EXISTS idx_sub_user ON Subscription(userId);
CREATE INDEX IF NOT EXISTS idx_task_log ON TaskRecord(missionLogId);
CREATE INDEX IF NOT EXISTS idx_team_att_date ON TeamMemberAttendance(attDate);
CREATE UNIQUE INDEX IF NOT EXISTS uq_team_att_member_day ON TeamMemberAttendance(personId, attDate);
CREATE INDEX IF NOT EXISTS idx_tt_school ON Timetable(schoolId);
CREATE INDEX IF NOT EXISTS idx_tt_school_class ON Timetable(schoolId, classId);
CREATE INDEX IF NOT EXISTS idx_ttrow_class ON TimetableRow(classId);
CREATE INDEX IF NOT EXISTS idx_ttrow_teacher ON TimetableRow(teacherId);
CREATE INDEX IF NOT EXISTS idx_ttrow_tt ON TimetableRow(timetableId);
CREATE INDEX IF NOT EXISTS idx_ttrh_class ON TimetableRowHistory(schoolId, classId);
CREATE INDEX IF NOT EXISTS idx_ttrh_tt ON TimetableRowHistory(timetableId);
CREATE INDEX IF NOT EXISTS idx_user_active_name ON User(active, name);
CREATE INDEX IF NOT EXISTS idx_user_email_lower ON User(lower(email));
CREATE INDEX IF NOT EXISTS idx_user_person ON User(personId);
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_username ON User(lower(username)) WHERE username IS NOT NULL AND username <> '';
CREATE INDEX IF NOT EXISTS idx_usercountry_country ON UserCountry(countryId);
CREATE INDEX IF NOT EXISTS idx_userschool_school ON UserSchool(schoolId);
