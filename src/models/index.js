import { prisma } from '../config/prisma.js';

/**
 * Domain model accessors backed by Prisma Client (MySQL).
 */
export const Models = {
  User: prisma.user,
  Organization: prisma.organization,
  Department: prisma.department,
  Location: prisma.location,
  Shift: prisma.shift,
  OvertimePolicy: prisma.overtimePolicy,
  EmployeeProfile: prisma.employeeProfile,
  AttendanceLog: prisma.attendanceLog,
  LeaveRequest: prisma.leaveRequest,
  Task: prisma.task,
  EmployeeDocument: prisma.employeeDocument,
  PerformanceGoal: prisma.performanceGoal,
  EmployeeSkill: prisma.employeeSkill,
  HelpDeskTicket: prisma.helpDeskTicket,
  TicketMessage: prisma.ticketMessage,
  Policy: prisma.policy,
  PolicyAcknowledgement: prisma.policyAcknowledgement,
  RoleDefinition: prisma.roleDefinition,
  OnboardingItem: prisma.onboardingItem,
  Resignation: prisma.resignation,
  IncrementRequest: prisma.incrementRequest,
  ApprovalWorkflow: prisma.approvalWorkflow,
  Notification: prisma.notification,
  AuditLog: prisma.auditLog,
  BackupRecord: prisma.backupRecord,
  Announcement: prisma.announcement,
  Integration: prisma.integration,
};

export default Models;
