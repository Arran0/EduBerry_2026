import * as XLSX from 'xlsx'
import { supabase } from './supabase'
import { fetchStudentPage, ProfileWithTeams, StudentQuery } from './admin'
import { fetchStaffDetailsMap, StaffDetails } from './staffDetails'
import type { StudentDetails } from './studentDetails'
import type { SupportStaff } from './supportStaff'
import { gradeShortLabel } from './grades'

// ============================================
// Profile manager exports
// --------------------------------------------
// The filtered roster as an .xlsx laid out exactly like the bulk-import
// templates (BulkImportModal → downloadTemplate), so an export can be edited
// and fed straight back through Import.
// ============================================

export const STUDENT_EXPORT_HEADERS = [
  'Email Address', 'Full Name', 'Role', 'Grade', 'Section',
  'Admission No', 'Roll No', 'Date of Birth', "Father's Name", "Mother's Name",
  "Guardian's Name", 'Phone', 'Nationality', 'Religion', 'Category', 'Blood Group', 'Address',
]

export const STAFF_EXPORT_HEADERS = [
  'Email Address', 'Full Name', 'Role',
  'Employee ID', 'Designation', 'Department', 'Subjects Taught', 'Employment Type',
  'Date of Joining', 'Date of Confirmation', 'Date of Retirement', 'CBSE Reg No',
  'Qualification', 'Teaching Diploma', 'UGC Net', 'Teaching Experience',
  'Date of Birth', 'Gender', 'Nationality', 'Religion', 'Category', 'Marital Status',
  'Blood Group', 'Phone', 'Alternate Phone',
  'Emergency Contact Name', 'Emergency Contact', 'Emergency Contact Relation',
  'Address', 'Aadhaar No', 'PAN No', 'EPF No', 'NPS No',
  'Bank Account No', 'Bank Name', 'IFSC Code',
]

const PAGE = 1000
// Ids go in the query string; a few hundred UUIDs keeps it well under URL limits.
const ID_CHUNK = 200

const today = () => new Date().toISOString().slice(0, 10)

/** Import reads a bare number as a grade and LKG/UKG/Pre-KG by their label. */
const gradeCell = (grade: number | null | undefined): string | number =>
  grade === null || grade === undefined ? '' : grade >= 1 ? grade : gradeShortLabel(grade)

function writeBook(sheets: { name: string; rows: (string | number)[][] }[], fileName: string) {
  const wb = XLSX.utils.book_new()
  for (const s of sheets) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s.rows), s.name)
  XLSX.writeFile(wb, fileName)
}

async function fetchStudentDetailsMap(ids: string[]): Promise<Record<string, StudentDetails>> {
  const map: Record<string, StudentDetails> = {}
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { data, error } = await supabase
      .from('student_details')
      .select('*')
      .in('student_id', ids.slice(i, i + ID_CHUNK))
    if (error) throw new Error(error.message)
    for (const row of (data as StudentDetails[]) ?? []) map[row.student_id] = row
  }
  return map
}

/**
 * Every student matching the manager's current search/filter/sort — not just
 * the rows scrolled into view — with their detail record. Returns the count.
 */
export async function exportStudents(query: StudentQuery): Promise<number> {
  const students: ProfileWithTeams[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { rows, total } = await fetchStudentPage(query, offset, PAGE)
    students.push(...rows)
    if (rows.length < PAGE || students.length >= total) break
  }
  const details = await fetchStudentDetailsMap(students.map(s => s.id))

  const rows = students.map(s => {
    const d = details[s.id]
    return [
      s.email ?? '', s.full_name ?? '', 'student', gradeCell(s.grade), s.section ?? '',
      d?.admission_no ?? '', d?.roll_no ?? '', d?.date_of_birth ?? '', d?.father_name ?? '', d?.mother_name ?? '',
      d?.guardian_name ?? '', d?.phone ?? '', d?.nationality ?? '', d?.religion ?? '', d?.category ?? '',
      d?.blood_group ?? '', d?.address ?? '',
    ]
  })
  writeBook([{ name: 'Students', rows: [STUDENT_EXPORT_HEADERS, ...rows] }], `students-${today()}.xlsx`)
  return students.length
}

/**
 * The staff list as filtered on screen. Accounts go on the first sheet — the
 * one Import reads. Support staff have no login or email, so they get a second
 * sheet in the same columns rather than rows Import would reject.
 */
export async function exportStaff(profiles: ProfileWithTeams[], support: SupportStaff[]): Promise<number> {
  const details: Record<string, StaffDetails> = {}
  const ids = profiles.map(p => p.id)
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    Object.assign(details, await fetchStaffDetailsMap(ids.slice(i, i + ID_CHUNK)))
  }

  const staffRows = profiles.map(p => {
    const d = details[p.id]
    const role = p.role === 'teacher' && p.is_non_teaching ? 'Non-Teaching' : p.role
    return [
      p.email ?? '', p.full_name ?? '', role,
      d?.employee_id ?? '', d?.designation ?? '', d?.department ?? '', d?.subjects_taught ?? '', d?.employment_type ?? '',
      d?.date_of_joining ?? '', d?.date_of_confirmation ?? '', d?.date_of_retirement ?? '', d?.cbse_reg_no ?? '',
      d?.qualification ?? '', d?.teaching_diploma ?? '', d?.ugc_net_qualified ?? '', d?.teaching_experience_years ?? '',
      d?.date_of_birth ?? '', d?.gender ?? '', d?.nationality ?? '', d?.religion ?? '', d?.category ?? '', d?.marital_status ?? '',
      d?.blood_group ?? '', d?.phone ?? '', d?.alternate_phone ?? '',
      d?.emergency_contact_name ?? '', d?.emergency_contact ?? '', d?.emergency_contact_relation ?? '',
      d?.address ?? '', d?.aadhaar_no ?? '', d?.pan_no ?? '', d?.epf_no ?? '', d?.nps_no ?? '',
      d?.bank_account_no ?? '', d?.bank_name ?? '', d?.ifsc_code ?? '',
    ]
  })

  const supportRows = support.map(s => [
    '', s.full_name, 'Support Staff',
    s.employee_id ?? '', s.designation ?? '', s.department ?? '', '', s.employment_type ?? '',
    s.date_of_joining ?? '', '', '', '',
    '', '', '', '',
    s.date_of_birth ?? '', s.gender ?? '', '', '', '', '',
    s.blood_group ?? '', s.phone ?? '', s.alternate_phone ?? '',
    s.emergency_contact_name ?? '', s.emergency_contact ?? '', '',
    s.address ?? '', s.aadhaar_no ?? '', s.pan_no ?? '', '', '',
    s.bank_account_no ?? '', s.bank_name ?? '', s.ifsc_code ?? '',
  ])

  const sheets = [{ name: 'Staff', rows: [STAFF_EXPORT_HEADERS, ...staffRows] }]
  if (supportRows.length) sheets.push({ name: 'Support Staff', rows: [STAFF_EXPORT_HEADERS, ...supportRows] })
  writeBook(sheets, `staff-${today()}.xlsx`)
  return profiles.length + support.length
}
