-- CreateIndex
CREATE INDEX IF NOT EXISTS "User_organizationId_status_idx" ON "User"("organizationId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Attendance_employeeId_date_idx" ON "Attendance"("employeeId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Attendance_organizationId_status_idx" ON "Attendance"("organizationId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StudyCenter_organizationId_status_idx" ON "StudyCenter"("organizationId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Student_organizationId_createdAt_idx" ON "Student"("organizationId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Student_programId_idx" ON "Student"("programId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "LeaveRequest_organizationId_startDate_idx" ON "LeaveRequest"("organizationId", "startDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SalaryConfig_userId_idx" ON "SalaryConfig"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Payroll_employeeId_month_idx" ON "Payroll"("employeeId", "month");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Payroll_organizationId_status_idx" ON "Payroll"("organizationId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Enrollment_organizationId_createdAt_idx" ON "Enrollment"("organizationId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Enrollment_programId_idx" ON "Enrollment"("programId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Enrollment_studentId_idx" ON "Enrollment"("studentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StudyCenterWallet_organizationId_idx" ON "StudyCenterWallet"("organizationId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CredentialRequest_organizationId_status_idx" ON "CredentialRequest"("organizationId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CredentialRequest_userId_idx" ON "CredentialRequest"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EditDeleteRequest_organizationId_status_idx" ON "EditDeleteRequest"("organizationId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EditDeleteRequest_userId_idx" ON "EditDeleteRequest"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InternalMark_organizationId_studentId_idx" ON "InternalMark"("organizationId", "studentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PayrollBatch_organizationId_status_idx" ON "PayrollBatch"("organizationId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProgramAllocation_organizationId_centerId_idx" ON "ProgramAllocation"("organizationId", "centerId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "UniversityAllocation_organizationId_centerId_idx" ON "UniversityAllocation"("organizationId", "centerId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SessionRequest_organizationId_status_idx" ON "SessionRequest"("organizationId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SessionRequest_userId_idx" ON "SessionRequest"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "FeeStructure_programId_idx" ON "FeeStructure"("programId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProgramFeeStructure_organizationId_universityId_programId_idx" ON "ProgramFeeStructure"("organizationId", "universityId", "programId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StudentStatusRequest_organizationId_status_idx" ON "StudentStatusRequest"("organizationId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "StudentStatusRequest_studentId_idx" ON "StudentStatusRequest"("studentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CommissionIn_organizationId_status_idx" ON "CommissionIn"("organizationId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CommissionOut_organizationId_status_idx" ON "CommissionOut"("organizationId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HiringRequest_organizationId_status_idx" ON "HiringRequest"("organizationId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "HiringRequest_departmentId_idx" ON "HiringRequest"("departmentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Candidate_organizationId_status_idx" ON "Candidate"("organizationId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "UniversityWalletLedger_organizationId_date_idx" ON "UniversityWalletLedger"("organizationId", "date");

