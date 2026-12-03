import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  canRemoveMembers,
  getGroupDirectory,
  getGroupProjectsProgress,
  getMyAccountStatement,
  linkMyAccountWithRoster,
  removeGroupMember,
} from '../services/belloHorizonteApi';
import type {
  AccountStatementRecord,
  DirectoryEntry,
  MembershipWithGroup,
  ProjectProgressRecord,
} from '../types/database';

type CommunitySubTab = 'directory' | 'projects' | 'account';

interface CommunityScreenProps {
  membership: MembershipWithGroup;
  currentUserId: string;
}

export function CommunityScreen({
  membership,
  currentUserId,
}: CommunityScreenProps): React.JSX.Element {
  const [subTab, setSubTab] = useState<CommunitySubTab>('directory');
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [projects, setProjects] = useState<ProjectProgressRecord[]>([]);
  const [statement, setStatement] = useState<AccountStatementRecord[]>([]);

  const [dniInput, setDniInput] = useState<string>('');
  const [linkingDni, setLinkingDni] = useState<boolean>(false);

  const allowRemove = canRemoveMembers(membership.rol);

  const loadAll = useCallback(async () => {
    setErrorMsg(null);
    try {
      const [dirData, projData, stmtData] = await Promise.all([
        getGroupDirectory(membership.group_id),
        getGroupProjectsProgress(membership.group_id),
        getMyAccountStatement(membership.group_id),
      ]);
      setDirectory(dirData);
      setProjects(projData);
      setStatement(stmtData);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo cargar la información de la comunidad.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [membership.group_id]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleRefresh = (): void => {
    setRefreshing(true);
    loadAll();
  };

  const handleRemoveNeighbor = (entry: DirectoryEntry): void => {
    if (!allowRemove || entry.user_id === currentUserId) return;
    Alert.alert(
      'Retirar vecino',
      `¿Confirmas retirar a ${entry.nombre} de ${membership.group.nombre}? Se conservará su historial de pagos y actas.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Retirar',
          style: 'destructive',
          onPress: async () => {
            try {
              await removeGroupMember(
                entry.membership_id,
                'Retiro aprobado por directiva desde la app'
              );
              await loadAll();
            } catch (err) {
              Alert.alert(
                'No se pudo retirar',
                err instanceof Error ? err.message : 'Error al retirar vecino.'
              );
            }
          },
        },
      ]
    );
  };

  const handleLinkDni = async (): Promise<void> => {
    const clean = dniInput.replace(/\D/g, '');
    if (clean.length < 8) {
      Alert.alert('DNI inválido', 'Ingresa tu número de DNI de 8 dígitos.');
      return;
    }
    setLinkingDni(true);
    try {
      await linkMyAccountWithRoster(membership.group_id, clean);
      setDniInput('');
      Alert.alert(
        'Padrón vinculado',
        'Tu cuenta quedó vinculada al Padrón Oficial y se actualizaron tus cuotas/estado de cuenta.'
      );
      await loadAll();
    } catch (err) {
      Alert.alert(
        'No se pudo vincular',
        err instanceof Error ? err.message : 'Verifica tu DNI con la directiva.'
      );
    } finally {
      setLinkingDni(false);
    }
  };

  const totalPending = statement.reduce(
    (acc, row) => acc + Number(row.saldo_pendiente || 0),
    0
  );

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />
      }
    >
      {/* Selector de sub-secciones */}
      <View style={styles.pillRow}>
        <Pressable
          style={[styles.pill, subTab === 'directory' && styles.pillActive]}
          onPress={() => setSubTab('directory')}
        >
          <Text
            style={[
              styles.pillText,
              subTab === 'directory' && styles.pillTextActive,
            ]}
          >
            Vecinos ({directory.length})
          </Text>
        </Pressable>
        <Pressable
          style={[styles.pill, subTab === 'projects' && styles.pillActive]}
          onPress={() => setSubTab('projects')}
        >
          <Text
            style={[
              styles.pillText,
              subTab === 'projects' && styles.pillTextActive,
            ]}
          >
            Conceptos ({projects.length})
          </Text>
        </Pressable>
        <Pressable
          style={[styles.pill, subTab === 'account' && styles.pillActive]}
          onPress={() => setSubTab('account')}
        >
          <Text
            style={[
              styles.pillText,
              subTab === 'account' && styles.pillTextActive,
            ]}
          >
            Mi Cuenta
          </Text>
        </Pressable>
      </View>

      {errorMsg && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{errorMsg}</Text>
        </View>
      )}

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color="#B91C1C" />
          <Text style={styles.loadingText}>Cargando comunidad…</Text>
        </View>
      ) : null}

      {/* 1. Directorio de Vecinos (Nombre + Cargo / Vecino — Ley 29733) */}
      {!loading && subTab === 'directory' && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Directorio de Vecinos</Text>
          <Text style={styles.sectionSub}>
            Solo muestra nombre y cargo directivo (privacidad Ley 29733).
          </Text>

          {directory.map((item) => (
            <View key={item.membership_id} style={styles.rowItem}>
              <View style={styles.rowLeft}>
                <Text style={styles.rowTitle}>{item.nombre}</Text>
                <Text
                  style={[
                    styles.roleBadge,
                    item.es_directiva && styles.roleBadgeBoard,
                  ]}
                >
                  {item.etiqueta_rol}
                </Text>
              </View>

              {allowRemove && item.user_id !== currentUserId && (
                <Pressable
                  style={styles.removeBtn}
                  onPress={() => handleRemoveNeighbor(item)}
                >
                  <Text style={styles.removeBtnText}>Retirar</Text>
                </Pressable>
              )}
            </View>
          ))}
        </View>
      )}

      {/* 2. Proyectos y Avance de Recaudación */}
      {!loading && subTab === 'projects' && (
        <View style={styles.stack}>
          {projects.length === 0 ? (
            <View style={styles.card}>
              <Text style={styles.sectionSub}>
                Aún no hay conceptos registrados (agua, luz, pistas o trámites).
              </Text>
            </View>
          ) : (
            projects.map((p) => (
              <View key={p.project_id} style={styles.card}>
                <Text style={styles.badgeSmall}>
                  {p.categoria.toUpperCase()} · {p.estado.toUpperCase()}
                </Text>
                <Text style={styles.rowTitle}>{p.titulo}</Text>
                {p.descripcion ? (
                  <Text style={styles.sectionSub}>{p.descripcion}</Text>
                ) : null}

                <View style={styles.metricBlock}>
                  <Text style={styles.metricLabel}>
                    Avance de obra / trámites: {p.avance_porcentaje}% (
                    {p.hitos_completados}/{p.hitos_totales} hitos)
                  </Text>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFillBlue,
                        { width: `${Math.min(100, p.avance_porcentaje)}%` },
                      ]}
                    />
                  </View>
                </View>

                <View style={styles.metricBlock}>
                  <Text style={styles.metricLabel}>
                    Recaudación: S/ {Number(p.total_recaudado).toFixed(2)} / S/{' '}
                    {Number(p.meta_recaudacion).toFixed(2)} (
                    {p.porcentaje_recaudacion}%)
                  </Text>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFillGreen,
                        {
                          width: `${Math.min(100, p.porcentaje_recaudacion)}%`,
                        },
                      ]}
                    />
                  </View>
                </View>
              </View>
            ))
          )}
        </View>
      )}

      {/* 3. Mi Estado de Cuenta (estrictamente privado por vecino) */}
      {!loading && subTab === 'account' && (
        <View style={styles.stack}>
          <View style={styles.balanceCard}>
            <Text style={styles.balanceLabel}>MI SALDO PENDIENTE</Text>
            <Text style={styles.balanceValue}>S/ {totalPending.toFixed(2)}</Text>
            <Text style={styles.balanceSub}>
              Incluye cuotas asignadas y multas por inasistencia aprobadas.
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Detalle de Cuotas y Multas</Text>
            {statement.length === 0 ? (
              <Text style={styles.sectionSub}>
                No tienes cuotas ni multas pendientes registradas.
              </Text>
            ) : (
              statement.map((row) => (
                <View key={row.charge_id} style={styles.rowItem}>
                  <View style={styles.rowLeft}>
                    <Text style={styles.rowTitle}>{row.descripcion}</Text>
                    <Text style={styles.sectionSub}>
                      {row.tipo_origen.toUpperCase()} · Pagado S/{' '}
                      {Number(row.monto_pagado).toFixed(2)} / S/{' '}
                      {Number(row.monto_total).toFixed(2)}
                    </Text>
                  </View>
                  <Text style={styles.amountText}>
                    S/ {Number(row.saldo_pendiente).toFixed(2)}
                  </Text>
                </View>
              ))
            )}
          </View>

          {/* Vincular DNI al Padrón Oficial */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Vincular con Padrón Oficial</Text>
            <Text style={styles.sectionSub}>
              Si la Tesorera registró tus cuotas antes de que instalaras la app,
              ingresa tu DNI para enlazar tu historial.
            </Text>
            <View style={styles.dniRow}>
              <TextInput
                style={styles.dniInput}
                value={dniInput}
                onChangeText={setDniInput}
                placeholder="DNI (8 dígitos)"
                keyboardType="number-pad"
                maxLength={8}
              />
              <Pressable
                style={styles.dniBtn}
                onPress={handleLinkDni}
                disabled={linkingDni}
              >
                <Text style={styles.dniBtnText}>
                  {linkingDni ? '...' : 'Vincular'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F3F4F6' },
  content: { padding: 14, gap: 12, paddingBottom: 32 },
  stack: { gap: 12 },
  pillRow: {
    flexDirection: 'row',
    backgroundColor: '#E5E7EB',
    borderRadius: 12,
    padding: 4,
    gap: 4,
  },
  pill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 9,
    alignItems: 'center',
  },
  pillActive: { backgroundColor: '#FFFFFF' },
  pillText: { fontSize: 12, fontWeight: '700', color: '#4B5563' },
  pillTextActive: { color: '#991B1B', fontWeight: '900' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: '#111827' },
  sectionSub: { fontSize: 12, color: '#4B5563' },
  rowItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
    paddingTop: 10,
    gap: 8,
  },
  rowLeft: { flex: 1, gap: 3 },
  rowTitle: { fontSize: 14, fontWeight: '700', color: '#111827' },
  roleBadge: {
    alignSelf: 'flex-start',
    fontSize: 11,
    fontWeight: '700',
    color: '#4B5563',
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  roleBadgeBoard: {
    color: '#1E40AF',
    backgroundColor: '#DBEAFE',
  },
  removeBtn: {
    borderWidth: 1,
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  removeBtnText: { fontSize: 11, fontWeight: '800', color: '#B91C1C' },
  badgeSmall: { fontSize: 10, fontWeight: '800', color: '#1D4ED8' },
  metricBlock: { gap: 4 },
  metricLabel: { fontSize: 12, fontWeight: '600', color: '#374151' },
  progressTrack: {
    height: 8,
    backgroundColor: '#E5E7EB',
    borderRadius: 999,
    overflow: 'hidden',
  },
  progressFillBlue: { height: '100%', backgroundColor: '#1D4ED8' },
  progressFillGreen: { height: '100%', backgroundColor: '#059669' },
  balanceCard: {
    backgroundColor: '#1E3A8A',
    borderRadius: 16,
    padding: 18,
    gap: 4,
  },
  balanceLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#BFDBFE',
    letterSpacing: 1,
  },
  balanceValue: { fontSize: 28, fontWeight: '900', color: '#FFFFFF' },
  balanceSub: { fontSize: 12, color: '#DBEAFE' },
  amountText: { fontSize: 14, fontWeight: '900', color: '#111827' },
  dniRow: { flexDirection: 'row', gap: 8 },
  dniInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
  },
  dniBtn: {
    backgroundColor: '#1D4ED8',
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  dniBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  loadingBox: { alignItems: 'center', padding: 24, gap: 8 },
  loadingText: { fontSize: 12, color: '#6B7280' },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  errorText: { color: '#991B1B', fontSize: 12, fontWeight: '600' },
});
