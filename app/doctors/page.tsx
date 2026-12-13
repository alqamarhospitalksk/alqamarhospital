"use client";

import { FormEvent, useEffect, useState } from "react";
import { Badge, Box, Button, Field, Flex, Grid, Heading, HStack, Input, Link, NativeSelect, Switch, Table, Text, Textarea } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowLeft, faFileLines, faPen, faPlus, faPrint, faUserDoctor, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { DateInput } from "../date-input";
import { printDoctorStatement } from "../doctor-statement-slip";
import { formatDate } from "../../lib/format-date";
import type { DoctorStatement } from "../../lib/doctor-statement";
import { type DaySchedule, formatScheduleLines, WEEK_DAYS_MONDAY_FIRST, WEEKDAY_NAMES } from "../../lib/doctor-availability";

// One row per weekday in the form. `on` = the doctor comes that day; the times are kept while a day is
// switched off so turning it back on restores them.
type ScheduleRow = { day: number; on: boolean; from: string; to: string };

const DEFAULT_FROM = "09:00";
const DEFAULT_TO = "17:00";

function scheduleRows(schedule: DaySchedule[] = []): ScheduleRow[] {
  return WEEK_DAYS_MONDAY_FIRST.map((day) => {
    const entry = schedule.find((item) => item.day === day);
    return { day, on: Boolean(entry), from: entry?.from ?? DEFAULT_FROM, to: entry?.to ?? DEFAULT_TO };
  });
}

type Doctor = {
  id: number;
  name: string;
  specialization: string;
  nameUrdu: string | null;
  specializationUrdu: string | null;
  qualifications: string | null;
  qualificationsUrdu: string | null;
  remarks: string | null;
  availability: string | null;
  availabilityDays: number[];
  availabilityFrom: string | null;
  availabilityTo: string | null;
  availabilitySchedule: DaySchedule[];
  consultationFee: string;
  hospitalSplitType: string;
  hospitalSplitValue: string;
  labSharePercent: string;
  xraySharePercent: string;
  ultrasoundSharePercent: string;
  ecgSharePercent: string;
  ecoSharePercent: string;
  admissionDailyFee: string;
  admissionSplitType: string;
  admissionSplitValue: string;
};

type DoctorForm = {
  name: string;
  specialization: string;
  nameUrdu: string;
  specializationUrdu: string;
  qualifications: string;
  qualificationsUrdu: string;
  remarks: string;
  schedule: ScheduleRow[];
  consultationFee: string;
  hospitalSplitType: string;
  hospitalSplitValue: string;
  labSharePercent: string;
  xraySharePercent: string;
  ultrasoundSharePercent: string;
  ecgSharePercent: string;
  ecoSharePercent: string;
  admissionDailyFee: string;
  admissionSplitType: string;
  admissionSplitValue: string;
};

const emptyForm: DoctorForm = {
  name: "",
  specialization: "",
  nameUrdu: "",
  specializationUrdu: "",
  qualifications: "",
  qualificationsUrdu: "",
  remarks: "",
  schedule: scheduleRows(),
  consultationFee: "",
  hospitalSplitType: "PERCENTAGE",
  hospitalSplitValue: "",
  labSharePercent: "",
  xraySharePercent: "",
  ultrasoundSharePercent: "",
  ecgSharePercent: "",
  ecoSharePercent: "",
  admissionDailyFee: "",
  admissionSplitType: "PERCENTAGE",
  admissionSplitValue: "",
};

export default function DoctorsPage() {
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  // "View statement": what a doctor earned and was paid in a date range. It opens on the unpaid
  // stretch (from the doctor's last payout day to today); the dates can be changed.
  const [statementDoctor, setStatementDoctor] = useState<Doctor | null>(null);
  const [statement, setStatement] = useState<DoctorStatement | null>(null);
  const [statementFrom, setStatementFrom] = useState("");
  const [statementTo, setStatementTo] = useState("");
  const [statementLoading, setStatementLoading] = useState(false);

  async function loadStatement(doctor: Doctor, from?: string, to?: string) {
    setStatementLoading(true);
    try {
      const query = new URLSearchParams();
      // Without dates the server picks the unpaid stretch; an emptied From means "from the beginning".
      if (from !== undefined) query.set("from", from || "all");
      if (to) query.set("to", to);
      const response = await fetch(`/api/doctors/${doctor.id}/statement?${query.toString()}`);
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(result.error ?? "Unable to load the statement.");
        return;
      }
      setStatement(result.statement);
      setStatementFrom(result.statement.from ?? "");
      setStatementTo(result.statement.to);
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setStatementLoading(false);
    }
  }

  function openStatement(doctor: Doctor) {
    setStatementDoctor(doctor);
    setStatement(null);
    void loadStatement(doctor);
  }

  async function printStatement() {
    if (!statement) return;
    const settings = await fetch("/api/hospital-settings").then((res) => (res.ok ? res.json() : null)).catch(() => null);
    printDoctorStatement(settings?.settings?.name || "Al Qamar General Hospital", statement);
  }

  async function loadDoctors() {
    const response = await fetch("/api/doctors");
    const result = await response.json().catch(() => ({ error: "Unable to read the doctors response." }));
    if (response.ok) setDoctors(result.doctors);
    else toast.error(result.error ?? "Unable to load doctors.");
  }

  useEffect(() => {
    async function loadInitialDoctors() {
      const response = await fetch("/api/doctors");
      const result = await response.json().catch(() => ({ error: "Unable to read the doctors response." }));
      if (response.ok) setDoctors(result.doctors);
      else toast.error(result.error ?? "Unable to load doctors.");
    }
    void loadInitialDoctors();
  }, []);

  function openAddModal() {
    setEditingId(null);
    setForm(emptyForm);
    setShowModal(true);
  }

  function openEditModal(doc: Doctor) {
    setEditingId(doc.id);
    setForm({
      name: doc.name,
      specialization: doc.specialization,
      nameUrdu: doc.nameUrdu ?? "",
      specializationUrdu: doc.specializationUrdu ?? "",
      qualifications: doc.qualifications ?? "",
      qualificationsUrdu: doc.qualificationsUrdu ?? "",
      remarks: doc.remarks ?? "",
      schedule: scheduleRows(doc.availabilitySchedule),
      consultationFee: doc.consultationFee,
      hospitalSplitType: doc.hospitalSplitType,
      hospitalSplitValue: doc.hospitalSplitValue,
      labSharePercent: doc.labSharePercent,
      xraySharePercent: doc.xraySharePercent,
      ultrasoundSharePercent: doc.ultrasoundSharePercent,
      ecgSharePercent: doc.ecgSharePercent,
      ecoSharePercent: doc.ecoSharePercent,
      admissionDailyFee: doc.admissionDailyFee,
      admissionSplitType: doc.admissionSplitType,
      admissionSplitValue: doc.admissionSplitValue,
    });
    setShowModal(true);
  }

  // A day switched on for the first time starts with the hours of the nearest day already on, so a
  // doctor with the same hours most days only needs the odd days changed.
  function setDayOn(day: number, on: boolean) {
    setForm((current) => {
      const index = current.schedule.findIndex((row) => row.day === day);
      const target = current.schedule[index];
      const untouched = target.from === DEFAULT_FROM && target.to === DEFAULT_TO;
      const before = current.schedule.slice(0, index).reverse().find((row) => row.on);
      const after = current.schedule.slice(index + 1).find((row) => row.on);
      const source = on && untouched ? before ?? after : undefined;
      const schedule = current.schedule.map((row) =>
        row.day === day ? { ...row, on, from: source?.from ?? row.from, to: source?.to ?? row.to } : row,
      );
      return { ...current, schedule };
    });
  }

  function setDayTime(day: number, field: "from" | "to", value: string) {
    setForm((current) => ({ ...current, schedule: current.schedule.map((row) => (row.day === day ? { ...row, [field]: value } : row)) }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      const url = editingId ? `/api/doctors/${editingId}` : "/api/doctors";
      const method = editingId ? "PATCH" : "POST";
      const { schedule, ...rest } = form;
      const availabilitySchedule = schedule.filter((row) => row.on).map(({ day, from, to }) => ({ day, from, to }));

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...rest, availabilitySchedule }),
      });
      const result = await response.json();
      if (!response.ok) {
        toast.error(result.error ?? "Unable to save doctor.");
        return;
      }
      toast.success(editingId ? `Details for ${result.doctor.name} updated successfully.` : `${result.doctor.name} added to the doctor register.`);
      setForm(emptyForm);
      setEditingId(null);
      setShowModal(false);
      await loadDoctors();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  const pageCount = Math.max(1, Math.ceil(doctors.length / pageSize));
  const visibleDoctors = doctors.slice((page - 1) * pageSize, page * pageSize);
  const firstRecord = doctors.length === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRecord = Math.min(page * pageSize, doctors.length);

  return (
    <Box minH="100vh" bg="#eef2f0" color="#0e2420">
      {/* Sticky Top Header */}
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <HStack gap="4">
          <Link href="/" color="#2da08b" _hover={{ color: "#1a8070" }} transition="color 0.15s ease">
            <FontAwesomeIcon icon={faArrowLeft} />
          </Link>
          <Box>
            <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em" color="#0e2420">
              Doctors Management
            </Heading>
          </Box>
        </HStack>
        <Button
          bg="#11695e"
          color="white"
          fontWeight="700"
          _hover={{ bg: "#0d5850" }}
          onClick={openAddModal}
        >
          <FontAwesomeIcon icon={faPlus} />
          &nbsp; Add Doctor
        </Button>
      </Flex>

      {/* Main Content */}
      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">


        {/* Doctor Register Table */}
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" boxShadow="0 2px 12px rgba(14,36,32,0.04)" overflow="hidden">
          <Box px="24px" py="20px" borderBottom="1px solid #edf2f0">
            <HStack justify="space-between">
              <HStack gap="3">
                <Flex w="34px" h="34px" bg="#e9f1ef" color="#126b68" borderRadius="9px" align="center" justify="center">
                  <FontAwesomeIcon icon={faUserDoctor} />
                </Flex>
                <Heading size="sm">Doctor Register</Heading>
              </HStack>
            </HStack>
          </Box>
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Doctor Name</Table.ColumnHeader>
                  <Table.ColumnHeader>Availability Schedule</Table.ColumnHeader>
                  <Table.ColumnHeader>Consultation Fee</Table.ColumnHeader>
                  <Table.ColumnHeader>Hospital Split Rule</Table.ColumnHeader>
                  <Table.ColumnHeader>Status</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Actions</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {doctors.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={6}>
                      <Text py="8" textAlign="center" color="#77908b">
                        No doctors registered yet.
                      </Text>
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  visibleDoctors.map((doctor) => (
                    <Table.Row key={doctor.id} _hover={{ bg: "#f9fbfa" }}>
                      <Table.Cell>
                        <Text fontWeight="700" fontSize="sm">
                          {doctor.name}
                        </Text>
                        <Text color="#77908b" fontSize="xs">
                          {doctor.specialization}
                        </Text>
                      </Table.Cell>
                      <Table.Cell fontSize="sm">
                        {doctor.availabilitySchedule?.length
                          ? formatScheduleLines(doctor.availabilitySchedule).map((line) => <Text key={line}>{line}</Text>)
                          : doctor.availability ?? "Not configured"}
                      </Table.Cell>
                      <Table.Cell fontWeight="800" color="#126b68">PKR {doctor.consultationFee}</Table.Cell>
                      <Table.Cell fontSize="sm">
                        <Badge colorPalette="purple" borderRadius="full">
                          {doctor.hospitalSplitValue}
                          {doctor.hospitalSplitType === "PERCENTAGE" ? "% Retained" : " PKR Retained"}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell>
                        <Badge colorPalette="green" borderRadius="full">
                          Active
                        </Badge>
                      </Table.Cell>
                      <Table.Cell textAlign="right">
                        <HStack justify="flex-end" gap="2">
                          <Button
                            size="xs"
                            variant="outline"
                            borderColor="#c8dad5"
                            color="#126b68"
                            _hover={{ bg: "#eef6f4" }}
                            onClick={() => openStatement(doctor)}
                          >
                            <FontAwesomeIcon icon={faFileLines} />
                            &nbsp; View Statement
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            borderColor="#c8dad5"
                            color="#126b68"
                            _hover={{ bg: "#eef6f4" }}
                            onClick={() => openEditModal(doctor)}
                          >
                            <FontAwesomeIcon icon={faPen} />
                            &nbsp; Edit
                          </Button>
                        </HStack>
                      </Table.Cell>
                    </Table.Row>
                  ))
                )}
              </Table.Body>
            </Table.Root>
          </Box>
          <Flex
            px="5"
            py="4"
            borderTop="1px solid #edf2f0"
            justify="space-between"
            align={{ base: "stretch", md: "center" }}
            direction={{ base: "column", md: "row" }}
            gap="3"
          >
            <Text fontSize="sm" color="#607d76">
              {doctors.length ? `Showing ${firstRecord}-${lastRecord} of ${doctors.length}` : "No records"}
            </Text>
            <HStack gap="2" flexWrap="wrap">
              <Text fontSize="sm" color="#607d76">Rows per page</Text>
              <NativeSelect.Root width="90px" size="sm">
                <NativeSelect.Field
                  value={String(pageSize)}
                  onChange={(event) => {
                    setPageSize(Number(event.target.value));
                    setPage(1);
                  }}
                >
                  <option value="10">10</option>
                  <option value="25">25</option>
                  <option value="50">50</option>
                  <option value="100">100</option>
                </NativeSelect.Field>
              </NativeSelect.Root>
              <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Previous
              </Button>
              {Array.from({ length: pageCount }, (_, index) => index + 1).map((p) => (
                <Button
                  key={p}
                  size="sm"
                  variant={p === page ? "solid" : "outline"}
                  bg={p === page ? "#123d3b" : undefined}
                  color={p === page ? "white" : undefined}
                  onClick={() => setPage(p)}
                >
                  {p}
                </Button>
              ))}
              <Button size="sm" variant="outline" disabled={page === pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))}>
                Next
              </Button>
            </HStack>
          </Flex>
        </Box>
      </Box>

      {/* Add / Edit Doctor Modal Dialog */}
      {showModal && (
        <Flex
          position="fixed"
          inset="0"
          bg="rgba(15, 30, 28, 0.55)"
          backdropFilter="blur(3px)"
          zIndex="100"
          align="center"
          justify="center"
          p="4"
        >
          <Box
            bg="white"
            borderRadius="16px"
            w="full"
            maxW="680px"
            boxShadow="0 20px 40px rgba(0,0,0,0.2)"
            overflow="hidden"
          >
            <Flex justify="space-between" align="center" px="28px" py="20px" bg="#123d3b" color="white">
              <HStack gap="3">
                <Flex w="36px" h="36px" bg="#d6e66c" color="#123d3b" borderRadius="10px" align="center" justify="center">
                  <FontAwesomeIcon icon={editingId ? faPen : faUserDoctor} />
                </Flex>
                <Box>
                  <Heading size="sm">{editingId ? "Edit Doctor Record" : "Register New Doctor"}</Heading>
                  <Text fontSize="xs" color="#a8c5bd">
                    Fee and split values apply to new OPD visits and payouts.
                  </Text>
                </Box>
              </HStack>
              <Button
                variant="ghost"
                color="white"
                _hover={{ bg: "#255d58" }}
                p="2"
                minW="auto"
                onClick={() => setShowModal(false)}
              >
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>

            <form onSubmit={submit}>
              <Box p="28px" maxH="75vh" overflowY="auto">


                <Grid templateColumns={{ base: "1fr", md: "repeat(2, 1fr)" }} gap="5">
                  <Field.Root required>
                    <Field.Label fontWeight="700">Doctor Name</Field.Label>
                    <Input
                      placeholder="e.g. Dr. Sarah Khan"
                      value={form.name}
                      onChange={(event) => setForm({ ...form, name: event.target.value })}
                    />
                  </Field.Root>

                  <Field.Root required>
                    <Field.Label fontWeight="700">Specialization</Field.Label>
                    <Input
                      placeholder="e.g. Cardiologist"
                      value={form.specialization}
                      onChange={(event) => setForm({ ...form, specialization: event.target.value })}
                    />
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">Doctor Name (Urdu)</Field.Label>
                    <Input
                      dir="rtl"
                      fontFamily="var(--font-urdu)"
                      placeholder="مثلاً ڈاکٹر سارہ خان"
                      value={form.nameUrdu}
                      onChange={(event) => setForm({ ...form, nameUrdu: event.target.value })}
                    />
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">Specialization (Urdu)</Field.Label>
                    <Input
                      dir="rtl"
                      fontFamily="var(--font-urdu)"
                      placeholder="مثلاً امراض قلب کے ماہر"
                      value={form.specializationUrdu}
                      onChange={(event) => setForm({ ...form, specializationUrdu: event.target.value })}
                    />
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">Qualifications (English)</Field.Label>
                    <Textarea
                      placeholder={"e.g. MBBS, FCPS (Cardiology)\nEx-Registrar, PIMS Islamabad"}
                      value={form.qualifications}
                      onChange={(event) => setForm({ ...form, qualifications: event.target.value })}
                    />
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">Qualifications (Urdu)</Field.Label>
                    <Textarea
                      dir="rtl"
                      fontFamily="var(--font-urdu)"
                      placeholder="مثلاً ایم بی بی ایس، ایف سی پی ایس (امراض قلب)"
                      value={form.qualificationsUrdu}
                      onChange={(event) => setForm({ ...form, qualificationsUrdu: event.target.value })}
                    />
                  </Field.Root>

                  <Field.Root gridColumn={{ md: "span 2" }}>
                    <Field.Label fontWeight="700">Remarks (optional)</Field.Label>
                    <Textarea
                      placeholder={"e.g. Casualty Medical Officer\nShown on the OPD slip under the qualifications; leave empty to hide"}
                      maxLength={500}
                      value={form.remarks}
                      onChange={(event) => setForm({ ...form, remarks: event.target.value })}
                    />
                  </Field.Root>

                  <Box gridColumn={{ md: "span 2" }}>
                    <Text fontWeight="700" fontSize="sm" mb="1">
                      Availability <Box as="span" color="#77908b" fontWeight="500">(switch on each day the doctor comes, then set that day&apos;s hours)</Box>
                    </Text>
                    <Box border="1px solid #d8e5e1" borderRadius="10px" overflow="hidden">
                      {form.schedule.map((row, index) => (
                        <Flex
                          key={row.day}
                          align="center"
                          gap="3"
                          wrap="wrap"
                          px="3"
                          py="2"
                          minH="52px"
                          bg={row.on ? "#f3faf8" : "white"}
                          borderTop={index === 0 ? undefined : "1px solid #e6eeeb"}
                        >
                          <Switch.Root
                            colorPalette="teal"
                            checked={row.on}
                            onCheckedChange={(details) => setDayOn(row.day, details.checked)}
                            minW="140px"
                          >
                            <Switch.HiddenInput />
                            <Switch.Control>
                              <Switch.Thumb />
                            </Switch.Control>
                            <Switch.Label fontWeight="700" fontSize="sm">{WEEKDAY_NAMES[row.day]}</Switch.Label>
                          </Switch.Root>
                          {row.on ? (
                            <HStack gap="2" flex="1" minW="240px">
                              <Input
                                type="time"
                                size="sm"
                                aria-label={`${WEEKDAY_NAMES[row.day]} from`}
                                value={row.from}
                                onChange={(event) => setDayTime(row.day, "from", event.target.value)}
                              />
                              <Text fontSize="sm" color="#77908b">to</Text>
                              <Input
                                type="time"
                                size="sm"
                                aria-label={`${WEEKDAY_NAMES[row.day]} to`}
                                value={row.to}
                                onChange={(event) => setDayTime(row.day, "to", event.target.value)}
                              />
                            </HStack>
                          ) : (
                            <Text fontSize="sm" color="#9aaba7">Not available</Text>
                          )}
                        </Flex>
                      ))}
                    </Box>
                  </Box>

                  <Field.Root required>
                    <Field.Label fontWeight="700">Consultation Fee (PKR)</Field.Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="1500"
                      value={form.consultationFee}
                      onChange={(event) => setForm({ ...form, consultationFee: event.target.value })}
                    />
                  </Field.Root>

                  <Field.Root required>
                    <Field.Label fontWeight="700">Hospital Split Type</Field.Label>
                    <NativeSelect.Root>
                      <NativeSelect.Field
                        value={form.hospitalSplitType}
                        onChange={(event) => setForm({ ...form, hospitalSplitType: event.target.value })}
                      >
                        <option value="PERCENTAGE">Percentage retained</option>
                        <option value="FIXED">Fixed amount retained</option>
                      </NativeSelect.Field>
                    </NativeSelect.Root>
                  </Field.Root>

                  <Field.Root required gridColumn={{ md: "span 2" }}>
                    <Field.Label fontWeight="700">Hospital Split Value</Field.Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder={form.hospitalSplitType === "PERCENTAGE" ? "20 (% retained by hospital)" : "300 (PKR retained per visit)"}
                      value={form.hospitalSplitValue}
                      onChange={(event) => setForm({ ...form, hospitalSplitValue: event.target.value })}
                    />
                  </Field.Root>

                  <Field.Root gridColumn={{ md: "span 2" }}>
                    <Field.Label fontWeight="700">Admission (in-patient) visits</Field.Label>
                    <Text fontSize="xs" color="#77908b" mt="-1" mb="1">
                      Charged on an admitted patient&apos;s bill for each day this doctor visits, with its own split — separate from the OPD split above.
                    </Text>
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">Visit Fee per Day (PKR)</Field.Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="0"
                      value={form.admissionDailyFee}
                      onChange={(event) => setForm({ ...form, admissionDailyFee: event.target.value })}
                    />
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">Admission Split</Field.Label>
                    <HStack gap="2">
                      <NativeSelect.Root width="55%">
                        <NativeSelect.Field
                          value={form.admissionSplitType}
                          onChange={(event) => setForm({ ...form, admissionSplitType: event.target.value })}
                        >
                          <option value="PERCENTAGE">% retained</option>
                          <option value="FIXED">PKR retained / day</option>
                        </NativeSelect.Field>
                      </NativeSelect.Root>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder={form.admissionSplitType === "PERCENTAGE" ? "20" : "500"}
                        value={form.admissionSplitValue}
                        onChange={(event) => setForm({ ...form, admissionSplitValue: event.target.value })}
                      />
                    </HStack>
                  </Field.Root>

                  <Field.Root gridColumn={{ md: "span 2" }}>
                    <Field.Label fontWeight="700">Diagnostic Referral Shares</Field.Label>
                    <Text fontSize="xs" color="#77908b" mt="-1" mb="1">
                      Percentage of each diagnostic receipt paid out to this doctor when they refer a patient for that test. Calculated automatically — no need to select it at billing time.
                    </Text>
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">Lab Share (%)</Field.Label>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      placeholder="0"
                      value={form.labSharePercent}
                      onChange={(event) => setForm({ ...form, labSharePercent: event.target.value })}
                    />
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">X-Ray Share (%)</Field.Label>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      placeholder="0"
                      value={form.xraySharePercent}
                      onChange={(event) => setForm({ ...form, xraySharePercent: event.target.value })}
                    />
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">Ultrasound Share (%)</Field.Label>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      placeholder="0"
                      value={form.ultrasoundSharePercent}
                      onChange={(event) => setForm({ ...form, ultrasoundSharePercent: event.target.value })}
                    />
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">ECG Share (%)</Field.Label>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      placeholder="0"
                      value={form.ecgSharePercent}
                      onChange={(event) => setForm({ ...form, ecgSharePercent: event.target.value })}
                    />
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">ECO Share (%)</Field.Label>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      placeholder="0"
                      value={form.ecoSharePercent}
                      onChange={(event) => setForm({ ...form, ecoSharePercent: event.target.value })}
                    />
                  </Field.Root>
                </Grid>
              </Box>

              <Flex justify="flex-end" gap="3" px="28px" py="18px" bg="#f7faf9" borderTop="1px solid #e2e9e6">
                <Button variant="outline" borderColor="#c8dad5" onClick={() => setShowModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" loading={saving} bg="#11695e" color="white" _hover={{ bg: "#0d5850" }}>
                  {editingId ? "Save Changes" : "Save Doctor Record"}
                </Button>
              </Flex>
            </form>
          </Box>
        </Flex>
      )}

      {/* Doctor statement: earnings and payouts in a date range */}
      {statementDoctor && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="100" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="900px" maxH="92vh" display="flex" flexDirection="column" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="28px" py="18px" bg="#123d3b" color="white">
              <HStack gap="3">
                <Flex w="36px" h="36px" bg="#d6e66c" color="#123d3b" borderRadius="10px" align="center" justify="center">
                  <FontAwesomeIcon icon={faFileLines} />
                </Flex>
                <Box>
                  <Heading size="sm">Statement · {statementDoctor.name}</Heading>
                  <Text fontSize="xs" color="#a8c5bd">
                    {statement?.lastPayoutDate ? `Last paid on ${formatDate(statement.lastPayoutDate)}. Showing what has built up since.` : "This doctor has not been paid yet."}
                  </Text>
                </Box>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "whiteAlpha.200" }} onClick={() => setStatementDoctor(null)} aria-label="Close">
                <FontAwesomeIcon icon={faXmark} />
              </Button>
            </Flex>

            <Flex px="28px" py="14px" gap="3" align="end" flexWrap="wrap" borderBottom="1px solid #e1e9e6" bg="#f7faf9">
              <Field.Root w="170px">
                <Field.Label fontSize="xs">From</Field.Label>
                <DateInput value={statementFrom} onChange={(e) => setStatementFrom(e.target.value)} max={statementTo || undefined} />
              </Field.Root>
              <Field.Root w="170px">
                <Field.Label fontSize="xs">To</Field.Label>
                <DateInput value={statementTo} onChange={(e) => setStatementTo(e.target.value)} min={statementFrom || undefined} />
              </Field.Root>
              <Button
                bg="#11695e"
                color="white"
                _hover={{ bg: "#0d5850" }}
                loading={statementLoading}
                disabled={!statementTo || Boolean(statementFrom && statementFrom > statementTo)}
                onClick={() => void loadStatement(statementDoctor, statementFrom, statementTo)}
              >
                Show statement
              </Button>
              <Button variant="outline" borderColor="#c8dad5" color="#126b68" disabled={!statement || statementLoading} onClick={() => void printStatement()}>
                <FontAwesomeIcon icon={faPrint} />
                &nbsp; Print
              </Button>
            </Flex>

            <Box overflowY="auto" px="28px" py="16px">
              {!statement ? (
                <Text py="8" textAlign="center" color="#77908b">Loading statement…</Text>
              ) : (
                <>
                  <Grid templateColumns={{ base: "repeat(2, 1fr)", md: "repeat(4, 1fr)" }} gap="3" mb="4">
                    {[
                      ["Brought forward", statement.opening, "#17252b"],
                      ["Earned in range", statement.earned, "#126b68"],
                      ["Paid in range", statement.paid, "#b45309"],
                      ["Balance due", statement.closing, statement.closing > 0.005 ? "#a34258" : "#22633e"],
                    ].map(([label, value, color]) => (
                      <Box key={String(label)} border="1px solid #e1e9e6" borderRadius="10px" px="3" py="2">
                        <Text fontSize="10px" fontWeight="800" color="#607d76" textTransform="uppercase">{label}</Text>
                        <Text fontWeight="800" color={String(color)}>PKR {Number(value).toLocaleString("en-PK", { maximumFractionDigits: 2 })}</Text>
                      </Box>
                    ))}
                  </Grid>
                  <Table.Root size="sm">
                    <Table.Header>
                      <Table.Row bg="#fafcfb">
                        <Table.ColumnHeader>Date</Table.ColumnHeader>
                        <Table.ColumnHeader>Type</Table.ColumnHeader>
                        <Table.ColumnHeader>Reference</Table.ColumnHeader>
                        <Table.ColumnHeader>Patient</Table.ColumnHeader>
                        <Table.ColumnHeader textAlign="right">Billed</Table.ColumnHeader>
                        <Table.ColumnHeader textAlign="right">Doctor share</Table.ColumnHeader>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {statement.rows.length === 0 ? (
                        <Table.Row><Table.Cell colSpan={6}><Text py="6" textAlign="center" color="#77908b">No earnings in this range.</Text></Table.Cell></Table.Row>
                      ) : (
                        statement.rows.map((row, index) => (
                          <Table.Row key={`${row.kind}-${row.reference}-${index}`}>
                            <Table.Cell fontSize="sm">{formatDate(row.date)}</Table.Cell>
                            <Table.Cell fontSize="xs">{row.detail}</Table.Cell>
                            <Table.Cell fontSize="xs">{row.reference}</Table.Cell>
                            <Table.Cell fontSize="sm">{row.patient}</Table.Cell>
                            <Table.Cell fontSize="sm" textAlign="right">{row.amount.toLocaleString("en-PK", { maximumFractionDigits: 2 })}</Table.Cell>
                            <Table.Cell fontSize="sm" textAlign="right" fontWeight="700">{row.doctorShare.toLocaleString("en-PK", { maximumFractionDigits: 2 })}</Table.Cell>
                          </Table.Row>
                        ))
                      )}
                    </Table.Body>
                  </Table.Root>
                  {statement.payments.length > 0 && (
                    <Box mt="4">
                      <Text fontSize="xs" fontWeight="800" color="#607d76" textTransform="uppercase" mb="1">Payments to the doctor in this range</Text>
                      {statement.payments.map((payment) => (
                        <Flex key={payment.id} justify="space-between" fontSize="sm" py="1" borderBottom="1px solid #edf2f0">
                          <Text>{formatDate(payment.date)}{payment.note ? ` · ${payment.note}` : ""}</Text>
                          <Text fontWeight="700">- PKR {payment.amount.toLocaleString("en-PK", { maximumFractionDigits: 2 })}</Text>
                        </Flex>
                      ))}
                    </Box>
                  )}
                </>
              )}
            </Box>
          </Box>
        </Flex>
      )}
    </Box>
  );
}
