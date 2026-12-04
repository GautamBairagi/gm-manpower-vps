import { prisma } from '../config/prisma.js';

export const runPayrollForOrganization = async ({ organizationId, month, year }) => {
  const employees = await prisma.employeeProfile.findMany({
    where: { user: { organizationId, isActive: true } },
  });

  const targetMonth = Number(month) || new Date().getMonth() + 1;
  const targetYear = Number(year) || new Date().getFullYear();

  const createdSnapshots = [];
  for (const emp of employees) {
    const grossSalary = Number(emp.baseSalary) || 0;
    const deductions = Math.round(grossSalary * 0.1 * 100) / 100;
    const netSalary = Math.max(0, grossSalary - deductions);

    const snapshot = await prisma.payrollSnapshot.create({
      data: {
        employeeId: emp.id,
        month: targetMonth,
        year: targetYear,
        grossSalary,
        deductions,
        netSalary,
        status: 'Draft',
        breakdown: { baseSalary: grossSalary, standardDeduction: deductions },
      },
      include: { employee: true },
    });
    createdSnapshots.push(snapshot);
  }

  return createdSnapshots;
};
