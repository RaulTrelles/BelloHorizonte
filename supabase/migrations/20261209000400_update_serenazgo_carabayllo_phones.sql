-- Actualizar contactos de Serenazgo de la Municipalidad de Carabayllo en association_info
UPDATE public.association_info
SET telefonos_emergencia = '[
  {
    "nombre": "Policía Nacional del Perú (PNP)",
    "numero": "105",
    "tipo": "emergencia"
  },
  {
    "nombre": "Central de Serenazgo — Carabayllo",
    "numero": "(01) 717-0500",
    "detalle": "Opción 1 / Anexo 1",
    "tipo": "serenazgo"
  },
  {
    "nombre": "Celular de Serenazgo — Carabayllo",
    "numero": "967 747 646",
    "tipo": "serenazgo"
  },
  {
    "nombre": "Bomberos Voluntarios",
    "numero": "116",
    "tipo": "emergencia"
  },
  {
    "nombre": "SAMU Emergencias Médicas",
    "numero": "106",
    "tipo": "salud"
  }
]'::jsonb,
    updated_at = now()
WHERE group_id = '11111111-1111-4111-8111-111111111111';
