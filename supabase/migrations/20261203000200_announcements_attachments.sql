-- ============================================================================
-- Migración v2.2 (Aditiva / Expand-Only):
-- Adjuntos (PDF o Imagen) en Comunicados Oficiales + Bucket announcements-media
-- ============================================================================

ALTER TABLE public.announcements
    ADD COLUMN IF NOT EXISTS adjunto_url text,
    ADD COLUMN IF NOT EXISTS adjunto_tipo text
        CHECK (adjunto_tipo IS NULL OR adjunto_tipo IN ('imagen', 'pdf')),
    ADD COLUMN IF NOT EXISTS adjunto_nombre text;

COMMENT ON COLUMN public.announcements.adjunto_url IS 'URL pública del adjunto (PDF o imagen) en bucket announcements-media.';
COMMENT ON COLUMN public.announcements.adjunto_tipo IS 'Tipo de adjunto: imagen o pdf.';
COMMENT ON COLUMN public.announcements.adjunto_nombre IS 'Nombre original del archivo adjunto.';

-- Bucket público announcements-media (máx. 10 MB, imágenes y PDF)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'announcements-media',
    'announcements-media',
    true,
    10485760,
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Políticas de Storage en storage.objects para announcements-media
DROP POLICY IF EXISTS announcements_media_select_public ON storage.objects;
CREATE POLICY announcements_media_select_public
    ON storage.objects
    FOR SELECT
    TO public
    USING (bucket_id = 'announcements-media');

DROP POLICY IF EXISTS announcements_media_insert_board ON storage.objects;
CREATE POLICY announcements_media_insert_board
    ON storage.objects
    FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'announcements-media'
        AND split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND public.is_group_board_or_admin((split_part(name, '/', 1))::uuid)
    );

DROP POLICY IF EXISTS announcements_media_delete_board ON storage.objects;
CREATE POLICY announcements_media_delete_board
    ON storage.objects
    FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'announcements-media'
        AND split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND public.is_group_board_or_admin((split_part(name, '/', 1))::uuid)
    );
