import { computeIncomeTax, type IncomeTaxSlab } from '@/lib/finance/income-tax-calculation';

export const CANONICAL_PAYROLL_VERSION = 'v9-flat-overtime-shift-rate';

// Operations (Oct 2026): every 12-hour OT duty pays a flat PKR 720, whatever the destination Site's salary.
export const OVERTIME_SHIFT_FLAT_RATE = 720;

export type CanonicalGuardDay = {
  guard_id: string;
  k_no?: number | string | null;
  guard_name?: string | null;
  work_date: string;
  attendance_record_id?: string | null;
  deployment_id?: string | null;
  assignment_type?: string | null;
  site_id?: string | null;
  zone_id?: string | null;
  client_id?: string | null;
  client_name?: string | null;
  site_name?: string | null;
  site_service_assignment_id?: string | null;
  monthly_salary?: number | string | null;
  earned_salary?: number | string | null;
  salary_source?: string | null;
  salary_candidate_count?: number | string | null;
  salary_ambiguous?: boolean | null;
  ot_hours?: number | string | null;
  overtime_amount?: number | string | null;
  salary_payment_responsibility?: string | null;
  benefit_snapshot?: unknown;
  commercial_rules_snapshot?: Record<string, unknown> | null;
  normal_evidence_count?: number | string | null;
  overtime_evidence_count?: number | string | null;
  requires_review?: boolean | null;
  overtime_deployment_id?: string | null;
  overtime_attendance_record_id?: string | null;
  overtime_site_id?: string | null;
  overtime_client_id?: string | null;
  overtime_site_service_assignment_id?: string | null;
  overtime_shift_type?: string | null;
  overtime_salary_payment_responsibility?: string | null;
  overtime_commercial_rules_snapshot?: Record<string, unknown> | null;
};

export type PayrollDeductionInput = { guard_id: string; amount: number | string | null };
export type PayrollImportedBaseline = {
  guard_id: string;
  working_days: number | string | null;
  monthly_salary: number | string | null;
  paid_salary: number | string | null;
  total_deductions: number | string | null;
  net_salary: number | string | null;
};

type SalarySegment = {
  key: string;
  client_id: string | null;
  client_name: string | null;
  site_id: string | null;
  site_name: string | null;
  site_service_assignment_id: string | null;
  monthly_salary: number;
  invoice_salary_rate: number | null;
  salary_payment_responsibility: string;
  days: number;
  raw_base_amount: number;
  first_date: string;
  last_date: string;
  salary_source: string | null;
};

function money(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number(String(value ?? '').replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : 0;
}

function round2(value: number) {
  return Number(value.toFixed(2));
}

function roundToTen(value: number) {
  return Math.round((value + Number.EPSILON) / 10) * 10;
}

function monthDays(date: string) {
  const [year, month] = date.slice(0, 7).split('-').map(Number);
  return new Date(year, month, 0).getDate();
}

function benefitForDay(snapshot: unknown, date: string) {
  if (!Array.isArray(snapshot)) return 0;
  const days = monthDays(date);
  return snapshot.reduce((sum, item: any) => {
    if (!item || item.payer === 'employee') return sum;
    const amount = money(item.amount);
    const frequency = String(item.frequency ?? 'monthly').toLowerCase();
    if (['daily', 'per_day', 'per_shift'].includes(frequency)) return sum + amount;
    if (frequency === 'monthly') return sum + amount / days;
    return sum;
  }, 0);
}

function normalizeResponsibility(value: unknown) {
  const normalized = String(value ?? 'company').toLowerCase();
  if (normalized === 'shared') return 'partial';
  return ['company', 'client', 'partial'].includes(normalized) ? normalized : 'company';
}

function clientSharePercent(responsibility: string, rules: Record<string, unknown> | null | undefined) {
  if (responsibility === 'client') return 100;
  if (responsibility !== 'partial') return 0;
  return Math.max(0, Math.min(100, money(rules?.client_salary_share_percent)));
}

export function calculateCanonicalPayroll(input: {
  days: CanonicalGuardDay[];
  advances?: PayrollDeductionInput[];
  uniforms?: PayrollDeductionInput[];
  imported?: PayrollImportedBaseline[];
  taxSlabs?: IncomeTaxSlab[];
}) {
  const importedByGuard = new Map((input.imported ?? []).map((row) => [row.guard_id, row]));

  type Acc = {
    guard_id: string;
    guard_name: string | null;
    k_no: number | string | null;
    normalDays: number;
    salaryRequiredDays: number;
    resolvedSalaryRequiredDays: number;
    missingSalaryDays: number;
    clientPaidZeroSalaryDays: number;
    rawBaseSalary: number;
    benefits: number;
    otHours: number;
    otAmount: number;
    clientGross: number;
    companyGross: number;
    latestDate: string;
    latestMonthlySalary: number;
    site_id: string | null;
    zone_id: string | null;
    reviewReasons: Set<string>;
    rates: Set<number>;
    evidenceCount: number;
    salarySegments: Map<string, SalarySegment>;
    hasClientResponsibility: boolean;
    hasCompanyResponsibility: boolean;
  };

  const byGuard = new Map<string, Acc>();

  for (const day of input.days) {
    if (!day.guard_id) continue;

    const acc = byGuard.get(day.guard_id) ?? {
      guard_id: day.guard_id,
      guard_name: day.guard_name ?? null,
      k_no: day.k_no ?? null,
      normalDays: 0,
      salaryRequiredDays: 0,
      resolvedSalaryRequiredDays: 0,
      missingSalaryDays: 0,
      clientPaidZeroSalaryDays: 0,
      rawBaseSalary: 0,
      benefits: 0,
      otHours: 0,
      otAmount: 0,
      clientGross: 0,
      companyGross: 0,
      latestDate: '',
      latestMonthlySalary: 0,
      site_id: null,
      zone_id: null,
      reviewReasons: new Set<string>(),
      rates: new Set<number>(),
      evidenceCount: 0,
      salarySegments: new Map<string, SalarySegment>(),
      hasClientResponsibility: false,
      hasCompanyResponsibility: false,
    };

    const hasNormal = Boolean(day.deployment_id);
    const monthly = money(day.monthly_salary);
    const rawBase = hasNormal && monthly > 0 ? monthly / monthDays(day.work_date) : 0;
    const benefit = hasNormal ? benefitForDay(day.benefit_snapshot, day.work_date) : 0;
    const normalGross = rawBase + benefit;
    const otHours = money(day.ot_hours);
    const otAmount = otHours > 0 ? (otHours / 12) * OVERTIME_SHIFT_FLAT_RATE : 0;
    const normalResp = normalizeResponsibility(day.salary_payment_responsibility);
    const normalShare = clientSharePercent(normalResp, day.commercial_rules_snapshot);
    const otResp = normalizeResponsibility(day.overtime_salary_payment_responsibility ?? day.salary_payment_responsibility);
    const otShare = clientSharePercent(otResp, day.overtime_commercial_rules_snapshot ?? day.commercial_rules_snapshot);

    if (hasNormal) {
      if (normalResp === 'client') acc.hasClientResponsibility = true;
      if (normalResp === 'company') acc.hasCompanyResponsibility = true;
      if (normalResp === 'partial') {
        acc.hasClientResponsibility = true;
        acc.hasCompanyResponsibility = true;
      }
    }
    if (otHours > 0) {
      if (otResp === 'client') acc.hasClientResponsibility = true;
      if (otResp === 'company') acc.hasCompanyResponsibility = true;
      if (otResp === 'partial') {
        acc.hasClientResponsibility = true;
        acc.hasCompanyResponsibility = true;
      }
    }

    if (hasNormal) {
      acc.normalDays += 1;
      acc.rawBaseSalary += rawBase;
      acc.benefits += benefit;

      // A zero salary is only an AKSS Payroll blocker when AKSS has some salary
      // responsibility. Source-confirmed client-paid duties may legitimately carry no
      // AKSS salary amount and must not be converted into false company exceptions.
      const salaryRequiredForAkss = normalResp !== 'client';
      if (salaryRequiredForAkss) {
        acc.salaryRequiredDays += 1;
        if (monthly > 0) acc.resolvedSalaryRequiredDays += 1;
        else {
          acc.missingSalaryDays += 1;
          acc.reviewReasons.add('missing_salary');
        }
      } else if (monthly <= 0) {
        acc.clientPaidZeroSalaryDays += 1;
      }

      if (monthly > 0) acc.rates.add(monthly);
      if (day.salary_ambiguous && salaryRequiredForAkss) acc.reviewReasons.add('ambiguous_site_service_rate');
      if (day.salary_source === 'legacy_site_salary_review' && salaryRequiredForAkss) acc.reviewReasons.add('legacy_site_salary_review');
      if (money(day.normal_evidence_count) > 1) acc.reviewReasons.add('duplicate_guard_day_evidence');
      if (
        day.requires_review
        && money(day.normal_evidence_count) <= 1
        && monthly > 0
        && !day.salary_ambiguous
        && day.salary_source !== 'legacy_site_salary_review'
      ) {
        acc.reviewReasons.add('source_review_required');
      }

      const segmentKey = [
        day.client_id ?? day.client_name ?? 'client',
        day.site_id ?? day.site_name ?? 'site',
        day.site_service_assignment_id ?? 'service',
        monthly,
        normalResp,
      ].join('|');
      const segment = acc.salarySegments.get(segmentKey) ?? {
        key: segmentKey,
        client_id: day.client_id ?? null,
        client_name: day.client_name ?? null,
        site_id: day.site_id ?? null,
        site_name: day.site_name ?? null,
        site_service_assignment_id: day.site_service_assignment_id ?? null,
        monthly_salary: monthly,
        invoice_salary_rate: day.salary_source === 'canonical_site_service_rate' || day.salary_source === 'client_paid_no_akss_salary' ? monthly : null,
        salary_payment_responsibility: normalResp,
        days: 0,
        raw_base_amount: 0,
        first_date: day.work_date,
        last_date: day.work_date,
        salary_source: day.salary_source ?? null,
      };
      segment.days += 1;
      segment.raw_base_amount += rawBase;
      if (day.work_date < segment.first_date) segment.first_date = day.work_date;
      if (day.work_date > segment.last_date) segment.last_date = day.work_date;
      acc.salarySegments.set(segmentKey, segment);
    }

    acc.otHours += otHours;
    acc.otAmount += otAmount;
    if (otHours > 0 && otAmount <= 0 && otResp !== 'client') acc.reviewReasons.add('missing_ot_shift_salary');
    if (otHours > 0 && Math.abs(otHours / 12 - Math.round(otHours / 12)) > 0.000001) {
      acc.reviewReasons.add('invalid_ot_shift_hours');
    }

    acc.clientGross += normalGross * normalShare / 100 + otAmount * otShare / 100;
    acc.companyGross += normalGross * (100 - normalShare) / 100 + otAmount * (100 - otShare) / 100;

    if (day.work_date >= acc.latestDate && hasNormal) {
      acc.latestDate = day.work_date;
      acc.latestMonthlySalary = monthly;
      acc.site_id = day.site_id ?? null;
      acc.zone_id = day.zone_id ?? null;
    } else if (!acc.latestDate && otHours > 0) {
      acc.site_id = day.overtime_site_id ?? day.site_id ?? null;
      acc.zone_id = day.zone_id ?? null;
    }

    acc.evidenceCount += 1;
    byGuard.set(day.guard_id, acc);
  }

  const rows = [...byGuard.values()].map((acc) => {
    const baseSalaryComplete = acc.salaryRequiredDays === acc.resolvedSalaryRequiredDays && acc.missingSalaryDays === 0;
    const paidBase = roundToTen(acc.rawBaseSalary);
    const systemAllowance = roundToTen(acc.benefits);
    const totalSalary = round2(paidBase + acc.otAmount);

    // A representative monthly salary is only safe for Payroll deductions/tax when
    // every AKSS-responsible normal-duty segment has a resolved rate. Client-paid
    // zero-salary duties do not block AKSS Payroll because they are not AKSS wages.
    const contractualMonthly = baseSalaryComplete
      ? (acc.latestMonthlySalary || Math.max(0, ...acc.rates))
      : 0;
    const annualTaxBase = contractualMonthly * 12;
    const incomeTax = contractualMonthly > 0 && input.taxSlabs?.length
      ? round2(computeIncomeTax(annualTaxBase, input.taxSlabs).tax / 12)
      : 0;
    const net = round2(totalSalary + systemAllowance - incomeTax);

    const grossForSplit = acc.clientGross + acc.companyGross;
    const clientRatio = grossForSplit > 0
      ? acc.clientGross / grossForSplit
      : acc.hasClientResponsibility && !acc.hasCompanyResponsibility
        ? 1
        : 0;
    const clientPaid = round2(net * clientRatio);
    const companyPaid = round2(net - clientPaid);
    const responsibility = acc.hasClientResponsibility && acc.hasCompanyResponsibility
      ? 'partial'
      : acc.hasClientResponsibility
        ? 'client'
        : 'company';
    const imported = importedByGuard.get(acc.guard_id);
    const importedNet = imported ? money(imported.net_salary) : null;
    const reasons = [...acc.reviewReasons];
    const reviewStatus = reasons.includes('missing_salary')
      ? 'unresolved_salary'
      : reasons.includes('ambiguous_site_service_rate')
        ? 'ambiguous_salary'
        : reasons.includes('missing_ot_shift_salary')
          ? 'unresolved_ot_shift_salary'
          : reasons.includes('invalid_ot_shift_hours')
            ? 'invalid_ot_shift_hours'
            : reasons.includes('duplicate_guard_day_evidence')
              ? 'attendance_conflict'
              : reasons.length
                ? 'needs_review'
                : 'matched';
    const otShifts = acc.otHours > 0 ? acc.otHours / 12 : 0;
    const otShiftRate = otShifts > 0 ? acc.otAmount / otShifts : 0;
    const salarySegments = [...acc.salarySegments.values()]
      .sort((a, b) => a.first_date.localeCompare(b.first_date) || a.key.localeCompare(b.key))
      .map((segment) => ({ ...segment, raw_base_amount: round2(segment.raw_base_amount) }));

    return {
      guard_id: acc.guard_id,
      site_id: acc.site_id,
      zone_id: acc.zone_id,
      working_days: acc.normalDays,
      monthly_salary: round2(contractualMonthly),
      paid_salary: paidBase,
      ot_hours: round2(acc.otHours),
      ot_rate: round2(otShiftRate),
      ot_amount: acc.otHours > 0 && acc.otAmount <= 0 && acc.hasCompanyResponsibility ? null : round2(acc.otAmount),
      allowance: systemAllowance,
      total_salary: totalSalary,
      total_deductions: 0,
      income_tax_withheld: incomeTax,
      net_salary: net,
      salary_payment_responsibility: responsibility,
      client_paid_amount: clientPaid,
      company_paid_amount: companyPaid,
      human_review_required: reasons.length > 0,
      calculation_variance: importedNet === null ? null : round2(net - importedNet),
      calculation_review_status: reviewStatus,
      notes: reasons.length
        ? `Calculated payroll requires review: ${reasons.join(', ')}.`
        : 'Base payroll calculated from effective Site Service salary on each payable Guard-Day.',
      payroll_engine_payload: {
        calculation_version: CANONICAL_PAYROLL_VERSION,
        base_salary_rule: 'SUM(effective_site_service_monthly_salary / calendar_days for each payable normal duty), rounded to nearest PKR 10 after monthly sum',
        client_sheet_rule: 'ROUND(sum_of_daily_effective_site_salary, -1)',
        overtime_rule: `12-hour OT shift = flat PKR ${OVERTIME_SHIFT_FLAT_RATE}`,
        overtime_shift_hours: 12,
        overtime_shift_count: round2(otShifts),
        overtime_shift_rate: round2(otShiftRate),
        rate_history: [...acc.rates].sort((a, b) => a - b),
        multiple_effective_rates: acc.rates.size > 1,
        base_salary_complete: baseSalaryComplete,
        salary_required_days: acc.salaryRequiredDays,
        resolved_salary_required_days: acc.resolvedSalaryRequiredDays,
        missing_salary_days: acc.missingSalaryDays,
        client_paid_zero_salary_days: acc.clientPaidZeroSalaryDays,
        salary_segments: salarySegments,
        representative_monthly_salary: contractualMonthly,
        eobi_basis_status: !baseSalaryComplete ? 'blocked_incomplete_akss_salary_segments'
          : acc.hasClientResponsibility ? 'client_salary_eobi_allocation_requires_review' : 'complete_akss_salary_basis_available',
        review_reasons: reasons,
        imported_baseline: imported ?? null,
        base_salary_raw: round2(acc.rawBaseSalary),
        base_salary_rounded_to_10: paidBase,
        system_allowance_seed: systemAllowance,
        overtime_amount: round2(acc.otAmount),
        income_tax_withheld: incomeTax,
        evidence_storage: 'payroll_daily_evidence',
        evidence_count: acc.evidenceCount,
        responsibility_evidence: {
          has_client_responsibility: acc.hasClientResponsibility,
          has_company_responsibility: acc.hasCompanyResponsibility,
        },
        payer_split: {
          client_ratio: round2(clientRatio * 100) / 100,
          client_percent: round2(clientRatio * 100),
          company_percent: round2((1 - clientRatio) * 100),
        },
      },
    };
  }).filter((row) => row.working_days > 0 || row.ot_hours > 0 || row.total_salary !== 0 || row.salary_payment_responsibility === 'client');

  const summary = rows.reduce((acc, row) => {
    acc.rows += 1;
    acc.working_days += row.working_days;
    acc.gross += row.total_salary + row.allowance;
    acc.net += row.net_salary;
    acc.company_paid += row.company_paid_amount;
    acc.client_paid += row.client_paid_amount;
    if (row.human_review_required) acc.review_rows += 1;
    return acc;
  }, { rows: 0, working_days: 0, gross: 0, net: 0, company_paid: 0, client_paid: 0, review_rows: 0 });

  return { rows, summary };
}
