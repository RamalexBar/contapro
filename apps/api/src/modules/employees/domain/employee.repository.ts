export interface EmployeeRecord {
  id: string;
  companyId: string;
  branchId: string;
  userId: string | null;
  documentType: string;
  documentNumber: string;
  firstName: string;
  lastName: string;
  middleName: string | null;
  secondLastName: string | null;
  workerType: string;
  workerSubtype: string;
  birthDate: Date | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  position: string;
  contractType: string;
  baseSalary: number;
  hireDate: Date;
  terminationDate: Date | null;
  status: string;
  eps: string | null;
  arlRiskLevel: string | null;
  pensionFund: string | null;
  compensationFund: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  salaryType: string;
  /** Tiempo parcial: horas por semana; null = jornada completa. */
  weeklyHours: number | null;
  withholdingDependents: boolean;
  withholdingHousingInterest: number;
  withholdingPrepaidHealth: number;
  withholdingVoluntaryPension: number;
}

export interface CreateEmployeeData {
  branchId: string;
  documentType: string;
  documentNumber: string;
  firstName: string;
  lastName: string;
  middleName?: string;
  secondLastName?: string;
  workerType?: string;
  workerSubtype?: string;
  birthDate?: Date;
  address?: string;
  phone?: string;
  email?: string;
  position: string;
  contractType: string;
  baseSalary: number;
  hireDate: Date;
  eps?: string;
  arlRiskLevel?: string;
  pensionFund?: string;
  compensationFund?: string;
  bankName?: string;
  bankAccountNumber?: string;
  salaryType?: string;
  weeklyHours?: number | null;
  withholdingDependents?: boolean;
  withholdingHousingInterest?: number;
  withholdingPrepaidHealth?: number;
  withholdingVoluntaryPension?: number;
}

export interface UpdateEmployeeData {
  userId?: string | null;
  firstName?: string;
  lastName?: string;
  middleName?: string;
  secondLastName?: string;
  workerType?: string;
  workerSubtype?: string;
  birthDate?: Date;
  address?: string;
  phone?: string | null;
  email?: string | null;
  position?: string;
  contractType?: string;
  baseSalary?: number;
  eps?: string;
  arlRiskLevel?: string;
  pensionFund?: string;
  compensationFund?: string;
  bankName?: string | null;
  bankAccountNumber?: string | null;
  salaryType?: string;
  weeklyHours?: number | null;
  withholdingDependents?: boolean;
  withholdingHousingInterest?: number;
  withholdingPrepaidHealth?: number;
  withholdingVoluntaryPension?: number;
}

export interface IEmployeeRepository {
  create(data: CreateEmployeeData): Promise<EmployeeRecord>;
  findById(id: string): Promise<EmployeeRecord | null>;
  findByIdOrThrow(id: string): Promise<EmployeeRecord>;
  findByUserId(userId: string): Promise<EmployeeRecord | null>;
  /** Para validar el vinculo empleado-usuario: el usuario debe ser de la misma empresa. */
  userExists(userId: string): Promise<boolean>;
  list(filter?: { branchId?: string; status?: string }): Promise<EmployeeRecord[]>;
  update(id: string, data: UpdateEmployeeData): Promise<EmployeeRecord>;
  deactivate(id: string, terminationDate: Date): Promise<EmployeeRecord>;
  listActiveForPeriod(branchId: string | null, startDate: Date, endDate: Date): Promise<EmployeeRecord[]>;
}
