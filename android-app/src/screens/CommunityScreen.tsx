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
  addRosterMember,
  canEditRoster,
  canManageRoster,
  canRemoveMembers,
  getAssociationRoster,
  getGroupDirectory,
  lookupReniecDni,
  removeGroupMember,
  updateRosterMember,
} from '../services/belloHorizonteApi';
import type {
  DirectoryEntry,
  MembershipRole,
  MembershipWithGroup,
  RosterRecord,
} from '../types/database';

interface CommunityScreenProps {
  membership: MembershipWithGroup;
  currentUserId: string;
}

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

function formatDatePE(iso?: string | null): string {
  if (!iso) return '—';
  const parts = iso.split('T')[0].split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function CommunityScreen({
  membership,
  currentUserId,
}: CommunityScreenProps): React.JSX.Element {
  const allowManageRoster = canManageRoster(membership.rol);
  const allowEditRoster = canEditRoster(membership.rol);
  const allowRemove = canRemoveMembers(membership.rol);

  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [roster, setRoster] = useState<RosterRecord[]>([]);
  const [search, setSearch] = useState<string>('');

  // Agregar al padrón (directiva)
  const [showAddForm, setShowAddForm] = useState<boolean>(false);
  const [newName, setNewName] = useState<string>('');
  const [newDni, setNewDni] = useState<string>('');
  const [newMz, setNewMz] = useState<string>('');
  const [newLote, setNewLote] = useState<string>('');
  const [newPhone, setNewPhone] = useState<string>('');
  const [newDesde, setNewDesde] = useState<string>(() => todayPeruIso());
  const [searchingDni, setSearchingDni] = useState<boolean>(false);
  const [savingNew, setSavingNew] = useState<boolean>(false);

  // Editar ficha del padrón
  const [editingRow, setEditingRow] = useState<RosterRecord | null>(null);
  const [editName, setEditName] = useState<string>('');
  const [editDni, setEditDni] = useState<string>('');
  const [editMz, setEditMz] = useState<string>('');
  const [editLote, setEditLote] = useState<string>('');
  const [editPhone, setEditPhone] = useState<string>('');
  const [editRole, setEditRole] = useState<MembershipRole>('miembro');
  const [editDesde, setEditDesde] = useState<string>('');
  const [editHasta, setEditHasta] = useState<string>('');
  const [savingEdit, setSavingEdit] = useState<boolean>(false);

  const loadAll = useCallback(async () => {
    setErrorMsg(null);
    try {
      const [dirData, rosterData] = await Promise.all([
        getGroupDirectory(membership.group_id),
        allowManageRoster
          ? getAssociationRoster(membership.group_id).catch(() => [])
          : Promise.resolve([]),
      ]);
      setDirectory(dirData);
      setRoster(rosterData);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo cargar el padrón de vecinos.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [membership.group_id, allowManageRoster]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleRefresh = (): void => {
    setRefreshing(true);
    loadAll();
  };

  const filteredDirectory = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return directory;
    return directory.filter((d) =>
      `${d.nombre} ${d.etiqueta_rol} ${d.direccion ?? ''}`.toLowerCase().includes(q)
    );
  }, [directory, search]);

  const filteredRoster = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return roster;
    return roster.filter((r) =>
      `${r.apellidos_nombres} ${r.dni ?? ''} ${r.manzana ?? ''} ${r.lote ?? ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [roster, search]);

  const handleLookupReniec = async (mode: 'new' | 'edit'): Promise<void> => {
    const targetDni = (mode === 'new' ? newDni : editDni).replace(/\D/g, '');
    if (targetDni.length !== 8) {
      Alert.alert('DNI inválido', 'Ingresa un DNI de 8 dígitos para consultar RENIEC.');
      return;
    }
    setSearchingDni(true);
    try {
      const res = await lookupReniecDni(targetDni);
      if (res.found && (res.apellidosNombres || res.nombreCompleto)) {
        const resolved = res.apellidosNombres || res.nombreCompleto || '';
        if (mode === 'new') {
          setNewName(resolved);
        } else {
          setEditName(resolved);
        }
        Alert.alert('RENIEC encontrado', resolved);
      } else {
        Alert.alert('Sin resultado', res.error || 'DNI no encontrado en RENIEC.');
      }
    } catch (err) {
      Alert.alert('Error RENIEC', err instanceof Error ? err.message : 'No se pudo consultar RENIEC.');
    } finally {
      setSearchingDni(false);
    }
  };

  const handleAddMember = async (): Promise<void> => {
    if (!newName.trim()) {
      Alert.alert('Campo requerido', 'Ingresa los apellidos y nombres del vecino.');
      return;
    }
    setSavingNew(true);
    try {
      await addRosterMember({
        groupId: membership.group_id,
        apellidosNombres: newName,
        dni: newDni.replace(/\D/g, '').slice(0, 8) || null,
        manzana: newMz,
        lote: newLote,
        telefono: newPhone,
        fechaDesde: newDesde || todayPeruIso(),
        createdBy: currentUserId,
      });
      setNewName('');
      setNewDni('');
      setNewMz('');
      setNewLote('');
      setNewPhone('');
      setNewDesde(todayPeruIso());
      setShowAddForm(false);
      Alert.alert('Registrado', 'Vecino agregado al Padrón Oficial.');
      loadAll();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'No se pudo registrar.');
    } finally {
      setSavingNew(false);
    }
  };

  const openEditModal = (r: RosterRecord): void => {
    setEditingRow(r);
    setEditName(r.apellidos_nombres);
    setEditDni(r.dni ?? '');
    setEditMz(r.manzana ?? '');
    setEditLote(r.lote ?? '');
    setEditPhone(r.telefono ?? '');
    setEditRole(r.rol_asignado ?? 'miembro');
    setEditDesde(r.fecha_desde ?? todayPeruIso());
    setEditHasta(r.fecha_hasta ?? '');
  };

  const handleSaveEdit = async (): Promise<void> => {
    if (!editingRow || !editName.trim()) return;
    if (editHasta && editDesde && editHasta < editDesde) {
      Alert.alert('Fechas inválidas', 'La fecha Hasta no puede ser anterior a Desde.');
      return;
    }
    setSavingEdit(true);
    try {
      await updateRosterMember({
        rosterId: editingRow.id,
        groupId: membership.group_id,
        apellidosNombres: editName,
        dni: editDni.replace(/\D/g, '').slice(0, 8) || null,
        manzana: editMz,
        lote: editLote,
        telefono: editPhone,
        rolAsignado: editRole,
        fechaDesde: editDesde || todayPeruIso(),
        fechaHasta: editHasta || null,
      });
      setEditingRow(null);
      Alert.alert('Actualizado', 'Ficha del padrón actualizada.');
      loadAll();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'No se pudo actualizar.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRemoveMember = (entry: DirectoryEntry): void => {
    Alert.alert(
      'Retirar vecino del padrón',
      `¿Confirmas retirar a ${entry.nombre}?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Retirar',
          style: 'destructive',
          onPress: async () => {
            try {
              await removeGroupMember(entry.membership_id, 'Retirado por directiva');
              loadAll();
            } catch (err) {
              Alert.alert('Error', err instanceof Error ? err.message : 'No se pudo retirar.');
            }
          },
        },
      ]
    );
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
    >
      <View style={styles.headerCard}>
        <View style={styles.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Padrón de Vecinos</Text>
            <Text style={styles.subtitle}>
              {allowManageRoster
                ? 'Padrón oficial de propietarios, fechas Desde/Hasta y contacto.'
                : 'Directiva y vecinos activos del padrón (sin datos de contacto por Ley 29733).'}
            </Text>
          </View>
          {allowManageRoster && (
            <Pressable
              style={styles.addBtn}
              onPress={() => setShowAddForm((v) => !v)}
            >
              <Text style={styles.addBtnText}>{showAddForm ? 'Cerrar' : '+ Agregar'}</Text>
            </Pressable>
          )}
        </View>

        <TextInput
          style={styles.searchInput}
          value={search}
          onChangeText={setSearch}
          placeholder="Buscar vecino, cargo o Mz./Lt...."
          placeholderTextColor="#9CA3AF"
        />
      </View>

      {allowManageRoster && showAddForm && (
        <View style={styles.formCard}>
          <Text style={styles.sectionTitle}>Registrar Vecino en Padrón</Text>
          <View style={styles.rowGap}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={newDni}
              onChangeText={(t) => setNewDni(t.replace(/\D/g, '').slice(0, 8))}
              keyboardType="number-pad"
              maxLength={8}
              placeholder="DNI (8 dígitos)"
            />
            <Pressable
              style={[styles.primaryBtnCompact, (searchingDni || newDni.length !== 8) && { opacity: 0.5 }]}
              disabled={searchingDni || newDni.length !== 8}
              onPress={() => handleLookupReniec('new')}
            >
              <Text style={styles.primaryBtnText}>{searchingDni ? '...' : 'RENIEC'}</Text>
            </Pressable>
            <TextInput
              style={[styles.input, { width: 60 }]}
              value={newMz}
              onChangeText={setNewMz}
              placeholder="Mz."
            />
            <TextInput
              style={[styles.input, { width: 60 }]}
              value={newLote}
              onChangeText={setNewLote}
              placeholder="Lt."
            />
          </View>
          <TextInput
            style={styles.input}
            value={newName}
            onChangeText={setNewName}
            placeholder="Apellidos y Nombres * (se completa con RENIEC)"
          />
          <View style={styles.rowGap}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={newPhone}
              onChangeText={setNewPhone}
              keyboardType="phone-pad"
              placeholder="Celular (opc.)"
            />
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={newDesde}
              onChangeText={setNewDesde}
              placeholder="Desde (YYYY-MM-DD)"
            />
          </View>
          <Pressable
            style={styles.primaryBtn}
            disabled={savingNew}
            onPress={handleAddMember}
          >
            <Text style={styles.primaryBtnText}>
              {savingNew ? 'Guardando...' : 'Guardar en Padrón Oficial'}
            </Text>
          </Pressable>
        </View>
      )}

      {errorMsg && <Text style={styles.errorText}>{errorMsg}</Text>}

      {loading ? (
        <ActivityIndicator size="large" color="#1E3A8A" style={{ marginTop: 24 }} />
      ) : allowManageRoster && roster.length > 0 ? (
        <View style={styles.listCard}>
          <Text style={styles.sectionTitle}>Padrón Oficial ({filteredRoster.length})</Text>
          {filteredRoster.map((r) => (
            <View key={r.id} style={styles.itemRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.itemName}>{r.apellidos_nombres}</Text>
                <Text style={styles.itemMeta}>
                  {r.manzana ? `Mz. ${r.manzana} ` : ''}
                  {r.lote ? `Lt. ${r.lote} · ` : ''}
                  {r.dni ? `DNI: ${r.dni}` : 'Sin DNI'}
                </Text>
                <Text style={styles.itemMeta}>
                  Desde: {formatDatePE(r.fecha_desde)} · Hasta: {formatDatePE(r.fecha_hasta)}
                </Text>
                {r.telefono && <Text style={styles.itemMeta}>Tel: {r.telefono}</Text>}
              </View>
              <View style={{ alignItems: 'flex-end', gap: 6 }}>
                <View style={styles.rolePill}>
                  <Text style={styles.rolePillText}>{r.rol_asignado.toUpperCase()}</Text>
                </View>
                {allowEditRoster && (
                  <Pressable style={styles.editBtn} onPress={() => openEditModal(r)}>
                    <Text style={styles.editBtnText}>Editar</Text>
                  </Pressable>
                )}
              </View>
            </View>
          ))}
        </View>
      ) : (
        <View style={styles.listCard}>
          <Text style={styles.sectionTitle}>
            Directorio del Padrón ({filteredDirectory.length})
          </Text>
          {filteredDirectory.map((d) => (
            <View key={d.membership_id} style={styles.itemRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.itemName}>{d.nombre}</Text>
                <Text style={styles.itemMeta}>
                  Desde: {formatDatePE(d.fecha_desde)} · Hasta: {formatDatePE(d.fecha_hasta)}
                </Text>
                {d.direccion && <Text style={styles.itemMeta}>📍 {d.direccion}</Text>}
                {d.telefono && <Text style={styles.itemMeta}>📞 {d.telefono}</Text>}
              </View>
              <View style={{ alignItems: 'flex-end', gap: 6 }}>
                <View style={[styles.rolePill, d.es_directiva && styles.boardPill]}>
                  <Text style={[styles.rolePillText, d.es_directiva && styles.boardPillText]}>
                    {d.etiqueta_rol}
                  </Text>
                </View>
                {allowRemove && d.user_id && d.user_id !== currentUserId && (
                  <Pressable onPress={() => handleRemoveMember(d)}>
                    <Text style={styles.removeLink}>Retirar</Text>
                  </Pressable>
                )}
              </View>
            </View>
          ))}
        </View>
      )}

      {/* Modal edición ficha padrón */}
      <Modal
        visible={editingRow !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEditingRow(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.sectionTitle}>Editar Vecino en Padrón</Text>
            <View style={styles.rowGap}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                value={editDni}
                onChangeText={(t) => setEditDni(t.replace(/\D/g, '').slice(0, 8))}
                keyboardType="number-pad"
                maxLength={8}
                placeholder="DNI"
              />
              <Pressable
                style={[styles.primaryBtnCompact, (searchingDni || editDni.length !== 8) && { opacity: 0.5 }]}
                disabled={searchingDni || editDni.length !== 8}
                onPress={() => handleLookupReniec('edit')}
              >
                <Text style={styles.primaryBtnText}>{searchingDni ? '...' : 'RENIEC'}</Text>
              </Pressable>
              <TextInput
                style={[styles.input, { width: 55 }]}
                value={editMz}
                onChangeText={setEditMz}
                placeholder="Mz."
              />
              <TextInput
                style={[styles.input, { width: 55 }]}
                value={editLote}
                onChangeText={setEditLote}
                placeholder="Lt."
              />
            </View>
            <TextInput
              style={styles.input}
              value={editName}
              onChangeText={setEditName}
              placeholder="Apellidos y Nombres (se completa con RENIEC)"
            />
            <TextInput
              style={styles.input}
              value={editPhone}
              onChangeText={setEditPhone}
              placeholder="Celular"
            />
            <View style={styles.rowGap}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                value={editDesde}
                onChangeText={setEditDesde}
                placeholder="Desde (YYYY-MM-DD)"
              />
              <TextInput
                style={[styles.input, { flex: 1 }]}
                value={editHasta}
                onChangeText={setEditHasta}
                placeholder="Hasta retiro (opc.)"
              />
            </View>
            <View style={styles.rowGap}>
              <Pressable
                style={[styles.primaryBtn, { flex: 1 }]}
                disabled={savingEdit}
                onPress={handleSaveEdit}
              >
                <Text style={styles.primaryBtnText}>
                  {savingEdit ? 'Guardando...' : 'Guardar'}
                </Text>
              </Pressable>
              <Pressable
                style={styles.cancelBtn}
                onPress={() => setEditingRow(null)}
              >
                <Text style={styles.cancelBtnText}>Cancelar</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F3F4F6' },
  content: { padding: 14, gap: 12, paddingBottom: 28 },
  headerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  rowGap: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  title: { fontSize: 18, fontWeight: '900', color: '#111827' },
  subtitle: { fontSize: 12, color: '#6B7280', marginTop: 2 },
  searchInput: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: '#111827',
  },
  addBtn: {
    backgroundColor: '#1E3A8A',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  addBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 12 },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    gap: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  listCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: '#111827', marginBottom: 6 },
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
    backgroundColor: '#059669',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  primaryBtnCompact: {
    backgroundColor: '#1E3A8A',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  primaryBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  cancelBtn: {
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  cancelBtnText: { color: '#374151', fontWeight: '700', fontSize: 13 },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
    gap: 8,
  },
  itemName: { fontSize: 13, fontWeight: '800', color: '#111827' },
  itemMeta: { fontSize: 11, color: '#6B7280', marginTop: 2 },
  rolePill: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  rolePillText: { fontSize: 10, fontWeight: '800', color: '#374151' },
  boardPill: { backgroundColor: '#DBEAFE' },
  boardPillText: { color: '#1E40AF' },
  editBtn: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  editBtnText: { fontSize: 11, fontWeight: '700', color: '#1D4ED8' },
  removeLink: { fontSize: 11, fontWeight: '700', color: '#DC2626' },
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
