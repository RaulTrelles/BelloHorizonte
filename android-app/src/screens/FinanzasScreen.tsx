import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  addFineRateSchedule,
  canCollectPayments,
  canViewGroupTreasury,
  createFeeConceptAndAssign,
  createProjectConcept,
  deleteFineRateSchedule,
  getAssociationRoster,
  getConceptCollectionSummary,
  getConceptDelinquentsDetail,
  getFineRateSchedules,
  getGroupChargesForTreasury,
  getGroupDirectory,
  getGroupFeeConcepts,
  getGroupMeetings,
  getGroupProjectsProgress,
  getMyAccountStatement,
  registerChargePayment,
} from '../services/belloHorizonteApi';
import type {
  AccountStatementRecord,
  ConceptCollectionSummaryRecord,
  ConceptDelinquentRecord,
  DirectoryEntry,
  FeeConceptRecord,
  FeeConceptType,
  FineRateScheduleRecord,
  MeetingRecord,
  MemberChargeRecord,
  MembershipWithGroup,
  ProjectProgressRecord,
  RosterRecord,
} from '../types/database';

type FinanzasSubTab =
  | 'mi_estado'
  | 'pendientes'
  | 'estado_general'
  | 'cuotas'
  | 'multas'
  | 'conceptos';

interface FinanzasScreenProps {
  membership: MembershipWithGroup;
  currentUserId: string;
}

const MONTH_SHORT: Record<string, string> = {
  '01': 'Ene',
  '02': 'Feb',
  '03': 'Mar',
  '04': 'Abr',
  '05': 'May',
  '06': 'Jun',
  '07': 'Jul',
  '08': 'Ago',
  '09': 'Sep',
  '10': 'Oct',
  '11': 'Nov',
  '12': 'Dic',
};

function todayPeruIso(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Lima',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function formatPeriodPE(iso?: string | null): string {
  if (!iso) return '—';
  if (/^\d{4}-\d{2}/.test(iso)) {
    const [y, m] = iso.slice(0, 7).split('-');
    return `${MONTH_SHORT[m] ?? m} ${y}`;
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    const ymd = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Lima',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
    const [y, m] = ymd.split('-');
    return `${MONTH_SHORT[m] ?? m} ${y}`;
  } catch {
    return iso.slice(0, 7);
  }
}

function formatDateOnlyPE(iso?: string | null): string {
  if (!iso) return '—';
  const parts = iso.split('T')[0].split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatDateTimePE(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('es-PE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function FinanzasScreen({
  membership,
  currentUserId,
}: FinanzasScreenProps): React.JSX.Element {
  const isBoardFinance = canViewGroupTreasury(membership.rol);
  const allowCollect = canCollectPayments(membership.rol);

  const [subTab, setSubTab] = useState<FinanzasSubTab>('mi_estado');
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Datos personales y pendientes (todos)
  const [myStatement, setMyStatement] = useState<AccountStatementRecord[]>([]);
  const [pendingScope, setPendingScope] = useState<'period' | 'total'>('period');
  const [pendingYear, setPendingYear] = useState<number>(() =>
    Number(todayPeruIso().slice(0, 4))
  );
  const [pendingMonth, setPendingMonth] = useState<number>(() =>
    Number(todayPeruIso().slice(5, 7))
  );
  const [pendingSummary, setPendingSummary] = useState<
    ConceptCollectionSummaryRecord[]
  >([]);
  const [totalDelinquents, setTotalDelinquents] = useState<
    ConceptDelinquentRecord[]
  >([]);
  const [expandedConceptKey, setExpandedConceptKey] = useState<string | null>(null);
  const [modalConcept, setModalConcept] =
    useState<ConceptCollectionSummaryRecord | null>(null);
  const [modalDelinquents, setModalDelinquents] = useState<
    ConceptDelinquentRecord[]
  >([]);
  const [loadingModal, setLoadingModal] = useState<boolean>(false);

  // Datos Directiva
  const [charges, setCharges] = useState<MemberChargeRecord[]>([]);
  const [concepts, setConcepts] = useState<FeeConceptRecord[]>([]);
  const [projects, setProjects] = useState<ProjectProgressRecord[]>([]);
  const [schedules, setSchedules] = useState<FineRateScheduleRecord[]>([]);
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [roster, setRoster] = useState<RosterRecord[]>([]);

  // Filtros Estado de Cuenta General
  const [searchNeighbor, setSearchNeighbor] = useState<string>('');
  const [filterYear, setFilterYear] = useState<string>('all');
  const [filterMonth, setFilterMonth] = useState<string>('all');
  const [filterConcept, setFilterConcept] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');

  // Form Nueva Cuota
  const [feeProjectId, setFeeProjectId] = useState<string>('');
  const [feeTitle, setFeeTitle] = useState<string>('');
  const [feeType, setFeeType] = useState<FeeConceptType>('cuota_ordinaria');
  const [feeAmount, setFeeAmount] = useState<string>('');
  const [feePeriod, setFeePeriod] = useState<string>(() => todayPeruIso().slice(0, 7));
  const [feeDueDate, setFeeDueDate] = useState<string>('');
  const [savingFee, setSavingFee] = useState<boolean>(false);

  // Form Nuevo Tramo Multa
  const [schedDesde, setSchedDesde] = useState<string>(() => todayPeruIso());
  const [schedHasta, setSchedHasta] = useState<string>('');
  const [schedDirigente, setSchedDirigente] = useState<string>('50');
  const [schedVecino, setSchedVecino] = useState<string>('30');
  const [schedRef, setSchedRef] = useState<string>('');
  const [savingSched, setSavingSched] = useState<boolean>(false);

  // Form Nuevo Concepto
  const [projTitle, setProjTitle] = useState<string>('');
  const [projDesc, setProjDesc] = useState<string>('');
  const [projMetaDinamica, setProjMetaDinamica] = useState<boolean>(true);
  const [projMeta, setProjMeta] = useState<string>('');
  const [projCosto, setProjCosto] = useState<string>('');
  const [savingProj, setSavingProj] = useState<boolean>(false);

  const loadAll = useCallback(async () => {
    setErrorMsg(null);
    try {
      const yParam = pendingScope === 'period' ? pendingYear : null;
      const mParam = pendingScope === 'period' ? pendingMonth : null;

      const [stmt, sumData, delData] = await Promise.all([
        getMyAccountStatement(membership.group_id),
        getConceptCollectionSummary(membership.group_id, yParam, mParam),
        pendingScope === 'total'
          ? getConceptDelinquentsDetail(membership.group_id, null, null, null)
          : Promise.resolve([]),
      ]);
      setMyStatement(stmt);
      setPendingSummary(sumData);
      setTotalDelinquents(delData);

      if (isBoardFinance) {
        const [chg, fc, pr, sc, mtg, dir, ros] = await Promise.all([
          getGroupChargesForTreasury(membership.group_id),
          getGroupFeeConcepts(membership.group_id),
          getGroupProjectsProgress(membership.group_id),
          getFineRateSchedules(membership.group_id),
          getGroupMeetings(membership.group_id, 50),
          getGroupDirectory(membership.group_id),
          getAssociationRoster(membership.group_id).catch(() => []),
        ]);
        setCharges(chg);
        setConcepts(fc);
        setProjects(pr);
        setSchedules(sc);
        setMeetings(mtg);
        setDirectory(dir);
        setRoster(ros);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo cargar Finanzas.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [
    membership.group_id,
    isBoardFinance,
    pendingScope,
    pendingYear,
    pendingMonth,
  ]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleRefresh = (): void => {
    setRefreshing(true);
    loadAll();
  };

  const resolvePersonName = useCallback(
    (userId: string | null, rosterId: string | null): string => {
      if (rosterId) {
        const r = roster.find((item) => item.id === rosterId);
        if (r) return r.apellidos_nombres;
      }
      if (userId) {
        const d = directory.find((item) => item.user_id === userId);
        if (d) return d.nombre;
      }
      return 'Vecino';
    },
    [roster, directory]
  );

  const openConceptModal = async (item: ConceptCollectionSummaryRecord): Promise<void> => {
    setModalConcept(item);
    setLoadingModal(true);
    try {
      const yParam = pendingScope === 'period' ? pendingYear : null;
      const mParam = pendingScope === 'period' ? pendingMonth : null;
      const rows = await getConceptDelinquentsDetail(
        membership.group_id,
        item.concept_key,
        yParam,
        mParam
      );
      setModalDelinquents(rows);
    } catch {
      setModalDelinquents([]);
    } finally {
      setLoadingModal(false);
    }
  };

  const getChargeRefIso = useCallback(
    (c: MemberChargeRecord): string => {
      if (c.fine_id) {
        const mtg = meetings.find((m) => m.id === c.fine_id);
        if (mtg?.fecha) return mtg.fecha;
      }
      if (c.fee_concept_id) {
        const fc = concepts.find((item) => item.id === c.fee_concept_id);
        if (fc?.periodo) return fc.periodo;
        if (fc?.fecha_vencimiento) return fc.fecha_vencimiento;
      }
      return c.fecha_vencimiento || c.created_at;
    },
    [concepts, meetings]
  );

  const getChargeConceptLabel = (c: MemberChargeRecord): string =>
    c.tipo_origen === 'multa' ? 'Multas por Inasistencia' : c.descripcion;

  const uniqueConcepts = useMemo(
    () =>
      Array.from(new Set(charges.map(getChargeConceptLabel).filter(Boolean))).sort(),
    [charges]
  );

  const uniqueYears = useMemo(
    () =>
      Array.from(
        new Set(charges.map((c) => getChargeRefIso(c).slice(0, 4)).filter(Boolean))
      ).sort((a, b) => b.localeCompare(a)),
    [charges, getChargeRefIso]
  );

  const filteredCharges = useMemo(() => {
    const q = searchNeighbor.trim().toLowerCase();
    return charges.filter((c) => {
      const name = resolvePersonName(c.user_id, c.roster_id);
      if (q && !name.toLowerCase().includes(q)) return false;
      const ref = getChargeRefIso(c);
      const yr = ref.slice(0, 4);
      const mo = ref.slice(5, 7);
      if (filterYear !== 'all' && yr !== filterYear) return false;
      if (filterMonth !== 'all' && mo !== filterMonth) return false;
      if (filterConcept !== 'all' && getChargeConceptLabel(c) !== filterConcept)
        return false;
      if (filterStatus !== 'all' && c.estado !== filterStatus) return false;
      return true;
    });
  }, [
    charges,
    searchNeighbor,
    filterYear,
    filterMonth,
    filterConcept,
    filterStatus,
    resolvePersonName,
    getChargeRefIso,
  ]);

  const generalTotals = useMemo(() => {
    const emitido = filteredCharges.reduce(
      (acc, c) => acc + Number(c.monto_total || 0),
      0
    );
    const pagado = filteredCharges.reduce(
      (acc, c) => acc + Number(c.monto_pagado || 0),
      0
    );
    return {
      emitido,
      pagado,
      saldo: Math.max(0, emitido - pagado),
    };
  }, [filteredCharges]);

  const handleRegisterPayment = (c: MemberChargeRecord): void => {
    const saldo = Math.max(
      0,
      Number(c.monto_total || 0) - Number(c.monto_pagado || 0)
    );
    if (saldo <= 0) return;
    Alert.alert(
      'Registrar Pago Completo',
      `¿Confirmas el cobro de S/ ${saldo.toFixed(2)} a ${resolvePersonName(
        c.user_id,
        c.roster_id
      )} por "${c.descripcion}"?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Confirmar Cobro',
          onPress: async () => {
            try {
              await registerChargePayment({
                chargeId: c.id,
                monto: saldo,
                metodo: 'efectivo',
              });
              Alert.alert('Pago registrado', 'El cobro se registró correctamente.');
              loadAll();
            } catch (err) {
              Alert.alert(
                'Error',
                err instanceof Error ? err.message : 'No se pudo registrar el pago.'
              );
            }
          },
        },
      ]
    );
  };

  const handleCreateFee = async (): Promise<void> => {
    const monto = Number(feeAmount);
    if (!feeTitle.trim() || Number.isNaN(monto) || monto <= 0) {
      Alert.alert('Datos incompletos', 'Ingresa descripción y monto mayor a 0.');
      return;
    }
    setSavingFee(true);
    try {
      const count = await createFeeConceptAndAssign({
        groupId: membership.group_id,
        projectId: feeProjectId || null,
        titulo: feeTitle,
        tipo: feeType,
        monto,
        periodo: feePeriod || todayPeruIso().slice(0, 7),
        fechaVencimiento: feeDueDate || null,
        createdBy: currentUserId,
      });
      setFeeTitle('');
      setFeeAmount('');
      setFeeProjectId('');
      setFeeDueDate('');
      Alert.alert('Cuota asignada', `Se generaron ${count} cargos a vecinos vigentes.`);
      loadAll();
    } catch (err) {
      Alert.alert(
        'Error',
        err instanceof Error ? err.message : 'No se pudo asignar la cuota.'
      );
    } finally {
      setSavingFee(false);
    }
  };

  const handleAddSchedule = async (): Promise<void> => {
    const d = Number(schedDirigente);
    const v = Number(schedVecino);
    if (!schedDesde || Number.isNaN(d) || Number.isNaN(v)) {
      Alert.alert('Datos inválidos', 'Verifica fecha Desde y montos.');
      return;
    }
    setSavingSched(true);
    try {
      await addFineRateSchedule({
        groupId: membership.group_id,
        vigenteDesde: schedDesde,
        vigenteHasta: schedHasta || null,
        montoDirigente: d,
        montoVecino: v,
        acuerdoReferencia: schedRef || null,
        createdBy: currentUserId,
      });
      setSchedHasta('');
      setSchedRef('');
      Alert.alert('Guardado', 'Nuevo tramo de multa configurado.');
      loadAll();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'No se pudo guardar.');
    } finally {
      setSavingSched(false);
    }
  };

  const handleCreateConcept = async (): Promise<void> => {
    if (!projTitle.trim()) {
      Alert.alert('Falta nombre', 'Ingresa el nombre del concepto.');
      return;
    }
    setSavingProj(true);
    try {
      await createProjectConcept({
        groupId: membership.group_id,
        titulo: projTitle,
        categoria: projMetaDinamica ? 'cuota_ordinaria' : 'otro',
        descripcion: projDesc,
        metaDinamica: projMetaDinamica,
        metaRecaudacion: Number(projMeta) || 0,
        costoServicio: Number(projCosto) || 0,
        createdBy: currentUserId,
      });
      setProjTitle('');
      setProjDesc('');
      setProjMeta('');
      setProjCosto('');
      Alert.alert('Creado', 'Concepto registrado correctamente.');
      loadAll();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'No se pudo crear.');
    } finally {
      setSavingProj(false);
    }
  };

  const myBalance = myStatement.reduce(
    (acc, r) => acc + Number(r.saldo_pendiente || 0),
    0
  );

  const tabs: Array<{ id: FinanzasSubTab; label: string }> = [
    { id: 'mi_estado', label: 'Mi Estado' },
    { id: 'pendientes', label: 'Pendientes' },
    ...(isBoardFinance
      ? [
          { id: 'estado_general' as const, label: 'Estado General' },
          { id: 'cuotas' as const, label: 'Cuotas' },
          { id: 'multas' as const, label: 'Multas' },
          { id: 'conceptos' as const, label: 'Conceptos' },
        ]
      : []),
  ];

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
    >
      {/* Sub-navegación horizontal */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.subTabsRow}
      >
        {tabs.map((t) => (
          <Pressable
            key={t.id}
            style={[styles.subTabBtn, subTab === t.id && styles.subTabBtnActive]}
            onPress={() => setSubTab(t.id)}
          >
            <Text
              style={[
                styles.subTabText,
                subTab === t.id && styles.subTabTextActive,
              ]}
            >
              {t.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      {errorMsg && <Text style={styles.errorText}>{errorMsg}</Text>}
      {loading ? (
        <ActivityIndicator size="large" color="#1E3A8A" style={{ marginTop: 24 }} />
      ) : null}

      {/* 1. MI ESTADO DE CUENTA (Personal) */}
      {!loading && subTab === 'mi_estado' && (
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>Mi Estado de Cuenta</Text>
            <View
              style={[
                styles.badge,
                { backgroundColor: myBalance > 0 ? '#FEE2E2' : '#DCFCE7' },
              ]}
            >
              <Text
                style={[
                  styles.badgeText,
                  { color: myBalance > 0 ? '#991B1B' : '#166534' },
                ]}
              >
                Saldo: S/ {myBalance.toFixed(2)}
              </Text>
            </View>
          </View>
          {myStatement.length === 0 ? (
            <Text style={styles.metaText}>
              No tienes cuotas ni multas pendientes registradas.
            </Text>
          ) : (
            myStatement.map((row) => {
              const ref = row.fecha_referencia || row.created_at;
              return (
                <View key={row.charge_id} style={styles.rowItem}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.itemTitle}>{row.descripcion}</Text>
                    <View style={styles.periodPill}>
                      <Text style={styles.periodPillText}>{formatPeriodPE(ref)}</Text>
                    </View>
                  </View>
                  <Text style={styles.metaText}>
                    Fecha: {formatDateTimePE(ref)} · {row.tipo_origen.toUpperCase()}
                  </Text>
                  <View style={[styles.rowBetween, { marginTop: 4 }]}>
                    <Text style={styles.metaText}>
                      Total: S/ {Number(row.monto_total).toFixed(2)} · Pagado: S/{' '}
                      {Number(row.monto_pagado).toFixed(2)}
                    </Text>
                    <Text style={styles.amountStrong}>
                      Saldo: S/ {Number(row.saldo_pendiente).toFixed(2)}
                    </Text>
                  </View>
                </View>
              );
            })
          )}
        </View>
      )}

      {/* 2. PENDIENTES POR CONCEPTO Y PERIODO */}
      {!loading && subTab === 'pendientes' && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Pendiente de Cobrar por Concepto</Text>
          <View style={styles.rowGap}>
            <Pressable
              style={[
                styles.chipBtn,
                pendingScope === 'period' && styles.chipBtnActive,
              ]}
              onPress={() => setPendingScope('period')}
            >
              <Text
                style={[
                  styles.chipText,
                  pendingScope === 'period' && styles.chipTextActive,
                ]}
              >
                Por periodo ({MONTH_SHORT[String(pendingMonth).padStart(2, '0')]}{' '}
                {pendingYear})
              </Text>
            </Pressable>
            <Pressable
              style={[
                styles.chipBtn,
                pendingScope === 'total' && styles.chipBtnActive,
              ]}
              onPress={() => setPendingScope('total')}
            >
              <Text
                style={[
                  styles.chipText,
                  pendingScope === 'total' && styles.chipTextActive,
                ]}
              >
                Total acumulado
              </Text>
            </Pressable>
          </View>

          {pendingScope === 'period' && (
            <View style={styles.rowGap}>
              <Pressable
                style={styles.stepBtn}
                onPress={() => {
                  if (pendingMonth === 1) {
                    setPendingMonth(12);
                    setPendingYear((y) => y - 1);
                  } else {
                    setPendingMonth((m) => m - 1);
                  }
                }}
              >
                <Text style={styles.stepBtnText}>◀ Mes ant.</Text>
              </Pressable>
              <Pressable
                style={styles.stepBtn}
                onPress={() => {
                  if (pendingMonth === 12) {
                    setPendingMonth(1);
                    setPendingYear((y) => y + 1);
                  } else {
                    setPendingMonth((m) => m + 1);
                  }
                }}
              >
                <Text style={styles.stepBtnText}>Mes sig. ▶</Text>
              </Pressable>
            </View>
          )}

          {pendingSummary.length === 0 ? (
            <Text style={styles.metaText}>
              Sin movimientos registrados en este filtro.
            </Text>
          ) : (
            pendingSummary.map((item) => {
              const isExpanded = expandedConceptKey === item.concept_key;
              const delList =
                pendingScope === 'total'
                  ? totalDelinquents.filter(
                      (d) => d.concept_key === item.concept_key
                    )
                  : [];
              return (
                <View key={item.concept_key} style={styles.rowItem}>
                  <Pressable
                    onPress={() => {
                      if (pendingScope === 'total') {
                        setExpandedConceptKey(isExpanded ? null : item.concept_key);
                      } else {
                        openConceptModal(item);
                      }
                    }}
                  >
                    <View style={styles.rowBetween}>
                      <Text style={styles.itemTitle}>{item.concept_title}</Text>
                      <Text style={styles.badgeRedText}>
                        {item.morosos_count} moroso(s)
                      </Text>
                    </View>
                    <Text style={styles.metaText}>
                      Pagado: S/ {Number(item.monto_pagado).toFixed(2)} (
                      {item.pagados_count} vecinos) · Pendiente: S/{' '}
                      {Number(item.monto_pendiente).toFixed(2)}
                    </Text>
                  </Pressable>
                  {pendingScope === 'total' && isExpanded && delList.length > 0 && (
                    <View style={styles.accordionBox}>
                      {delList.map((d, idx) => (
                        <View
                          key={`${d.neighbor_key}-${idx}`}
                          style={{
                            flexDirection: 'row',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            paddingVertical: 7,
                            borderTopWidth: idx > 0 ? 1 : 0,
                            borderTopColor: '#E5E7EB',
                            gap: 8,
                          }}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: '#111827' }}>
                              {d.neighbor_name}
                            </Text>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                              {Boolean(d.lote) && (
                                <Text style={{ fontSize: 10, color: '#6B7280' }}>{d.lote}</Text>
                              )}
                              <View style={styles.periodPill}>
                                <Text style={styles.periodPillText}>
                                  {formatPeriodPE(d.periodo_label)}
                                </Text>
                              </View>
                            </View>
                          </View>
                          <Text style={{ fontSize: 12, fontWeight: '800', color: '#B91C1C' }}>
                            S/ {Number(d.saldo_pendiente).toFixed(2)}
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              );
            })
          )}
        </View>
      )}

      {/* 3. ESTADO DE CUENTA GENERAL (Solo Directiva) */}
      {!loading && isBoardFinance && subTab === 'estado_general' && (
        <>
          <View style={styles.kpiGrid}>
            <View style={styles.kpiBox}>
              <Text style={styles.kpiLabel}>Generado</Text>
              <Text style={styles.kpiVal}>S/ {generalTotals.emitido.toFixed(2)}</Text>
            </View>
            <View style={styles.kpiBox}>
              <Text style={styles.kpiLabel}>Recaudado</Text>
              <Text style={[styles.kpiVal, { color: '#059669' }]}>
                S/ {generalTotals.pagado.toFixed(2)}
              </Text>
            </View>
            <View style={styles.kpiBox}>
              <Text style={styles.kpiLabel}>Por Cobrar</Text>
              <Text style={[styles.kpiVal, { color: '#DC2626' }]}>
                S/ {generalTotals.saldo.toFixed(2)}
              </Text>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              Estado de Cuenta General ({filteredCharges.length})
            </Text>
            <TextInput
              style={styles.input}
              value={searchNeighbor}
              onChangeText={setSearchNeighbor}
              placeholder="Filtrar por vecino..."
            />
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.rowGap}
            >
              <Pressable
                style={[styles.chipBtn, filterStatus === 'all' && styles.chipBtnActive]}
                onPress={() => setFilterStatus('all')}
              >
                <Text style={[styles.chipText, filterStatus === 'all' && styles.chipTextActive]}>
                  Todos
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.chipBtn,
                  filterStatus === 'pendiente' && styles.chipBtnActive,
                ]}
                onPress={() => setFilterStatus('pendiente')}
              >
                <Text
                  style={[
                    styles.chipText,
                    filterStatus === 'pendiente' && styles.chipTextActive,
                  ]}
                >
                  Pendientes
                </Text>
              </Pressable>
              <Pressable
                style={[styles.chipBtn, filterStatus === 'pagado' && styles.chipBtnActive]}
                onPress={() => setFilterStatus('pagado')}
              >
                <Text
                  style={[
                    styles.chipText,
                    filterStatus === 'pagado' && styles.chipTextActive,
                  ]}
                >
                  Pagados
                </Text>
              </Pressable>
              {uniqueYears.map((yr) => (
                <Pressable
                  key={yr}
                  style={[styles.chipBtn, filterYear === yr && styles.chipBtnActive]}
                  onPress={() => setFilterYear(filterYear === yr ? 'all' : yr)}
                >
                  <Text style={[styles.chipText, filterYear === yr && styles.chipTextActive]}>
                    {yr}
                  </Text>
                </Pressable>
              ))}
              {uniqueConcepts.map((desc) => (
                <Pressable
                  key={desc}
                  style={[styles.chipBtn, filterConcept === desc && styles.chipBtnActive]}
                  onPress={() => setFilterConcept(filterConcept === desc ? 'all' : desc)}
                >
                  <Text
                    style={[styles.chipText, filterConcept === desc && styles.chipTextActive]}
                  >
                    {desc}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>

            {filteredCharges.slice(0, 80).map((c) => {
              const saldo = Math.max(
                0,
                Number(c.monto_total || 0) - Number(c.monto_pagado || 0)
              );
              return (
                <View key={c.id} style={styles.rowItem}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.itemTitle}>
                      {resolvePersonName(c.user_id, c.roster_id)}
                    </Text>
                    <View style={styles.periodPill}>
                      <Text style={styles.periodPillText}>
                        {formatPeriodPE(getChargeRefIso(c))}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.metaText}>{c.descripcion}</Text>
                  <View style={[styles.rowBetween, { marginTop: 4 }]}>
                    <Text style={styles.metaText}>
                      Monto: S/ {Number(c.monto_total).toFixed(2)} · Saldo: S/{' '}
                      {saldo.toFixed(2)} ({c.estado})
                    </Text>
                    {allowCollect &&
                      c.estado !== 'pagado' &&
                      c.estado !== 'exonerado' && (
                        <Pressable
                          style={styles.payBtn}
                          onPress={() => handleRegisterPayment(c)}
                        >
                          <Text style={styles.payBtnText}>Cobrar</Text>
                        </Pressable>
                      )}
                  </View>
                </View>
              );
            })}
          </View>
        </>
      )}

      {/* 4. ASIGNACIÓN DE CUOTAS (Solo Directiva) */}
      {!loading && isBoardFinance && subTab === 'cuotas' && (
        <>
          {allowCollect && (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Asignar Cuota por Periodo</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.rowGap}
              >
                {projects.map((pr) => (
                  <Pressable
                    key={pr.project_id}
                    style={[
                      styles.chipBtn,
                      feeProjectId === pr.project_id && styles.chipBtnActive,
                    ]}
                    onPress={() => {
                      setFeeProjectId(pr.project_id);
                      setFeeTitle(pr.titulo);
                      setFeeType('cuota_proyecto');
                      if (Number(pr.costo_servicio) > 0) {
                        setFeeAmount(String(Number(pr.costo_servicio)));
                      }
                    }}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        feeProjectId === pr.project_id && styles.chipTextActive,
                      ]}
                    >
                      {pr.titulo}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
              <TextInput
                style={styles.input}
                value={feeTitle}
                onChangeText={setFeeTitle}
                placeholder="Descripción de la cuota *"
              />
              <View style={styles.rowGap}>
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  value={feeAmount}
                  onChangeText={setFeeAmount}
                  keyboardType="decimal-pad"
                  placeholder="Monto S/ *"
                />
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  value={feePeriod}
                  onChangeText={setFeePeriod}
                  placeholder="Periodo YYYY-MM"
                />
              </View>
              <TextInput
                style={styles.input}
                value={feeDueDate}
                onChangeText={setFeeDueDate}
                placeholder="Vencimiento YYYY-MM-DD (opc.)"
              />
              <Pressable
                style={styles.primaryBtn}
                disabled={savingFee}
                onPress={handleCreateFee}
              >
                <Text style={styles.primaryBtnText}>
                  {savingFee ? 'Generando...' : 'Crear cuota y generar cargos'}
                </Text>
              </Pressable>
            </View>
          )}

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Cuotas Asignadas ({concepts.length})</Text>
            {concepts.map((fc) => (
              <View key={fc.id} style={styles.rowItem}>
                <View style={styles.rowBetween}>
                  <Text style={styles.itemTitle}>{fc.titulo}</Text>
                  <Text style={styles.amountStrong}>
                    S/ {Number(fc.monto).toFixed(2)}
                  </Text>
                </View>
                <Text style={styles.metaText}>
                  Periodo: {formatPeriodPE(fc.periodo || fc.fecha_vencimiento || fc.created_at)}{' '}
                  · Venc: {formatDateOnlyPE(fc.fecha_vencimiento)} · Creación:{' '}
                  {formatDateOnlyPE(fc.created_at)}
                </Text>
              </View>
            ))}
          </View>
        </>
      )}

      {/* 5. CONFIGURACIÓN DE MULTAS (Solo Directiva) */}
      {!loading && isBoardFinance && subTab === 'multas' && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>
            Configuración de Multas por Tramos ({schedules.length})
          </Text>
          <View style={styles.rowGap}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={schedDesde}
              onChangeText={setSchedDesde}
              placeholder="Desde YYYY-MM-DD"
            />
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={schedHasta}
              onChangeText={setSchedHasta}
              placeholder="Hasta (opc.)"
            />
          </View>
          <View style={styles.rowGap}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={schedDirigente}
              onChangeText={setSchedDirigente}
              keyboardType="decimal-pad"
              placeholder="Dirigente S/"
            />
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={schedVecino}
              onChangeText={setSchedVecino}
              keyboardType="decimal-pad"
              placeholder="Vecino S/"
            />
          </View>
          <TextInput
            style={styles.input}
            value={schedRef}
            onChangeText={setSchedRef}
            placeholder="Acuerdo / Acta (opc.)"
          />
          <Pressable
            style={styles.primaryBtn}
            disabled={savingSched}
            onPress={handleAddSchedule}
          >
            <Text style={styles.primaryBtnText}>
              {savingSched ? 'Guardando...' : '+ Nuevo tramo'}
            </Text>
          </Pressable>

          {schedules.map((s) => (
            <View key={s.id} style={styles.rowItem}>
              <View style={styles.rowBetween}>
                <Text style={styles.itemTitle}>
                  Desde {formatDateOnlyPE(s.vigente_desde)}
                  {s.vigente_hasta
                    ? ` hasta ${formatDateOnlyPE(s.vigente_hasta)}`
                    : ' (vigente)'}
                </Text>
                <Pressable
                  onPress={() =>
                    deleteFineRateSchedule(s.id, membership.group_id).then(loadAll)
                  }
                >
                  <Text style={styles.badgeRedText}>Eliminar</Text>
                </Pressable>
              </View>
              <Text style={styles.metaText}>
                Dirigente: S/ {Number(s.monto_dirigente).toFixed(2)} · Vecino: S/{' '}
                {Number(s.monto_vecino).toFixed(2)}
              </Text>
              {s.acuerdo_referencia && (
                <Text style={styles.metaText}>{s.acuerdo_referencia}</Text>
              )}
            </View>
          ))}
        </View>
      )}

      {/* 6. CREACIÓN DE CONCEPTOS (Solo Directiva) */}
      {!loading && isBoardFinance && subTab === 'conceptos' && (
        <>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Nuevo Concepto</Text>
            <TextInput
              style={styles.input}
              value={projTitle}
              onChangeText={setProjTitle}
              placeholder="Nombre del concepto *"
            />
            <View style={styles.rowGap}>
              <Pressable
                style={[styles.chipBtn, projMetaDinamica && styles.chipBtnActive]}
                onPress={() => setProjMetaDinamica(true)}
              >
                <Text
                  style={[styles.chipText, projMetaDinamica && styles.chipTextActive]}
                >
                  Meta dinámica (socios)
                </Text>
              </Pressable>
              <Pressable
                style={[styles.chipBtn, !projMetaDinamica && styles.chipBtnActive]}
                onPress={() => setProjMetaDinamica(false)}
              >
                <Text
                  style={[styles.chipText, !projMetaDinamica && styles.chipTextActive]}
                >
                  Presupuesto fijo
                </Text>
              </Pressable>
            </View>
            <View style={styles.rowGap}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                value={projCosto}
                onChangeText={setProjCosto}
                keyboardType="decimal-pad"
                placeholder="Costo por vecino S/"
              />
              {!projMetaDinamica && (
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  value={projMeta}
                  onChangeText={setProjMeta}
                  keyboardType="decimal-pad"
                  placeholder="Meta total S/"
                />
              )}
            </View>
            <TextInput
              style={styles.input}
              value={projDesc}
              onChangeText={setProjDesc}
              placeholder="Descripción / Acuerdos"
            />
            <Pressable
              style={styles.primaryBtn}
              disabled={savingProj}
              onPress={handleCreateConcept}
            >
              <Text style={styles.primaryBtnText}>
                {savingProj ? 'Guardando...' : 'Crear concepto'}
              </Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Conceptos ({projects.length})</Text>
            {projects.map((p) => (
              <View key={p.project_id} style={styles.rowItem}>
                <View style={styles.rowBetween}>
                  <Text style={styles.itemTitle}>{p.titulo}</Text>
                  <Text style={styles.metaText}>{p.avance_porcentaje}% avance</Text>
                </View>
                <Text style={styles.metaText}>
                  Costo: S/ {Number(p.costo_servicio || 0).toFixed(2)} · Recaudado: S/{' '}
                  {Number(p.total_recaudado).toFixed(2)} / S/{' '}
                  {Number(p.meta_recaudacion).toFixed(2)} ({p.porcentaje_recaudacion}%)
                </Text>
              </View>
            ))}
          </View>
        </>
      )}

      {/* Modal detalle de morosos por concepto */}
      <Modal
        visible={modalConcept !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setModalConcept(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.cardTitle}>{modalConcept?.concept_title}</Text>
            <Text style={styles.metaText}>
              Pagado: S/ {Number(modalConcept?.monto_pagado ?? 0).toFixed(2)} (
              {modalConcept?.pagados_count ?? 0} vecinos) · Pendiente: S/{' '}
              {Number(modalConcept?.monto_pendiente ?? 0).toFixed(2)}
            </Text>
            {loadingModal ? (
              <ActivityIndicator size="small" color="#1E3A8A" />
            ) : modalDelinquents.length === 0 ? (
              <Text style={styles.metaText}>Sin vecinos morosos en este periodo.</Text>
            ) : (
              <ScrollView style={{ maxHeight: 320 }}>
                {modalDelinquents.map((d, idx) => (
                  <View
                    key={`${d.neighbor_key}-${idx}`}
                    style={[
                      styles.rowItem,
                      { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.itemTitle}>{d.neighbor_name}</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                        {Boolean(d.lote) && (
                          <Text style={styles.metaText}>{d.lote}</Text>
                        )}
                        <View style={styles.periodPill}>
                          <Text style={styles.periodPillText}>
                            {formatPeriodPE(d.periodo_label)}
                          </Text>
                        </View>
                      </View>
                    </View>
                    <Text style={styles.badgeRedText}>
                      S/ {Number(d.saldo_pendiente).toFixed(2)}
                    </Text>
                  </View>
                ))}
              </ScrollView>
            )}
            <Pressable
              style={styles.primaryBtn}
              onPress={() => setModalConcept(null)}
            >
              <Text style={styles.primaryBtnText}>Cerrar</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F3F4F6' },
  content: { padding: 14, gap: 12, paddingBottom: 28 },
  subTabsRow: { gap: 8, paddingVertical: 2 },
  subTabBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  subTabBtnActive: { backgroundColor: '#1E3A8A', borderColor: '#1E3A8A' },
  subTabText: { fontSize: 12, fontWeight: '700', color: '#374151' },
  subTabTextActive: { color: '#FFFFFF' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  cardTitle: { fontSize: 15, fontWeight: '900', color: '#111827' },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  rowGap: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  rowItem: {
    paddingVertical: 9,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
    gap: 3,
  },
  itemTitle: { fontSize: 13, fontWeight: '800', color: '#111827', flex: 1 },
  metaText: { fontSize: 11, color: '#6B7280' },
  amountStrong: { fontSize: 12, fontWeight: '900', color: '#111827' },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  badgeText: { fontSize: 11, fontWeight: '800' },
  badgeRedText: { fontSize: 11, fontWeight: '800', color: '#B91C1C' },
  periodPill: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  periodPillText: { fontSize: 10, fontWeight: '800', color: '#92400E' },
  chipBtn: {
    backgroundColor: '#F3F4F6',
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  chipBtnActive: { backgroundColor: '#1E3A8A' },
  chipText: { fontSize: 11, fontWeight: '700', color: '#374151' },
  chipTextActive: { color: '#FFFFFF' },
  stepBtn: {
    backgroundColor: '#EFF6FF',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  stepBtnText: { fontSize: 11, fontWeight: '700', color: '#1D4ED8' },
  accordionBox: {
    marginTop: 6,
    backgroundColor: '#F9FAFB',
    padding: 8,
    borderRadius: 8,
    gap: 3,
  },
  kpiGrid: { flexDirection: 'row', gap: 8 },
  kpiBox: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  kpiLabel: { fontSize: 10, fontWeight: '700', color: '#6B7280' },
  kpiVal: { fontSize: 14, fontWeight: '900', color: '#111827', marginTop: 2 },
  input: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: '#111827',
  },
  primaryBtn: {
    backgroundColor: '#1E3A8A',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  payBtn: {
    backgroundColor: '#059669',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  payBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 11 },
  errorText: { color: '#DC2626', fontSize: 12, fontWeight: '700' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 18,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
});
