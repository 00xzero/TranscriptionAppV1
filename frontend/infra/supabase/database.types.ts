export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      app_users: {
        Row: {
          created_at: string
          id: string
          workos_user_id: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          workos_user_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          workos_user_id?: string | null
        }
        Relationships: []
      }
      failed_events: {
        Row: {
          error_message: string
          error_stack: string | null
          event_data: Json
          event_name: string
          failed_at: string
          id: string
          job_id: string | null
          resolution_notes: string | null
          resolved_at: string | null
          resolved_by: string | null
          transcript_id: string | null
        }
        Insert: {
          error_message: string
          error_stack?: string | null
          event_data: Json
          event_name: string
          failed_at?: string
          id?: string
          job_id?: string | null
          resolution_notes?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          transcript_id?: string | null
        }
        Update: {
          error_message?: string
          error_stack?: string | null
          event_data?: Json
          event_name?: string
          failed_at?: string
          id?: string
          job_id?: string | null
          resolution_notes?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          transcript_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "failed_events_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "failed_events_transcript_id_fkey"
            columns: ["transcript_id"]
            isOneToOne: false
            referencedRelation: "transcripts"
            referencedColumns: ["id"]
          },
        ]
      }
      job_events: {
        Row: {
          created_at: string
          from_status: string | null
          id: string
          job_id: string
          metadata: Json | null
          to_status: string
        }
        Insert: {
          created_at?: string
          from_status?: string | null
          id?: string
          job_id: string
          metadata?: Json | null
          to_status: string
        }
        Update: {
          created_at?: string
          from_status?: string | null
          id?: string
          job_id?: string
          metadata?: Json | null
          to_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_events_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      jobs: {
        Row: {
          created_at: string
          error_detail: string | null
          error_message: string | null
          error_type: string | null
          finished_at: string | null
          id: string
          idempotency_key: string | null
          inngest_event_id: string | null
          result_object_key: string | null
          started_at: string | null
          status: string
          transcript_id: string
          type: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          error_detail?: string | null
          error_message?: string | null
          error_type?: string | null
          finished_at?: string | null
          id?: string
          idempotency_key?: string | null
          inngest_event_id?: string | null
          result_object_key?: string | null
          started_at?: string | null
          status?: string
          transcript_id: string
          type?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          error_detail?: string | null
          error_message?: string | null
          error_type?: string | null
          finished_at?: string | null
          id?: string
          idempotency_key?: string | null
          inngest_event_id?: string | null
          result_object_key?: string | null
          started_at?: string | null
          status?: string
          transcript_id?: string
          type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "jobs_transcript_id_fkey"
            columns: ["transcript_id"]
            isOneToOne: false
            referencedRelation: "transcripts"
            referencedColumns: ["id"]
          },
        ]
      }
      organisations: {
        Row: {
          created_at: string
          id: string
          name: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "organisations_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["id"]
          },
        ]
      }
      people: {
        Row: {
          created_at: string
          hidden: boolean
          id: string
          name: string
          organisation_id: string | null
          preferred_color: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          hidden?: boolean
          id?: string
          name: string
          organisation_id?: string | null
          preferred_color: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          hidden?: boolean
          id?: string
          name?: string
          organisation_id?: string | null
          preferred_color?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "people_organisation_owner_fk"
            columns: ["organisation_id", "user_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "people_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          created_at: string
          deleting_at: string | null
          id: string
          name: string
          parent_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          deleting_at?: string | null
          id?: string
          name: string
          parent_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          deleting_at?: string | null
          id?: string
          name?: string
          parent_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "projects_parent_fk"
            columns: ["parent_id", "user_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "projects_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["id"]
          },
        ]
      }
      segments: {
        Row: {
          algo_version: string
          created_at: string
          diarization_index: number | null
          end_ms: number
          id: string
          is_edited: boolean
          is_filler: boolean
          revision: number
          speaker_id: string | null
          start_ms: number
          text: string
          transcript_id: string
          updated_at: string
        }
        Insert: {
          algo_version?: string
          created_at?: string
          diarization_index?: number | null
          end_ms: number
          id?: string
          is_edited?: boolean
          is_filler?: boolean
          revision?: number
          speaker_id?: string | null
          start_ms: number
          text?: string
          transcript_id: string
          updated_at?: string
        }
        Update: {
          algo_version?: string
          created_at?: string
          diarization_index?: number | null
          end_ms?: number
          id?: string
          is_edited?: boolean
          is_filler?: boolean
          revision?: number
          speaker_id?: string | null
          start_ms?: number
          text?: string
          transcript_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "segments_detected_speaker_fk"
            columns: ["transcript_id", "diarization_index"]
            isOneToOne: false
            referencedRelation: "speakers"
            referencedColumns: ["transcript_id", "diarization_index"]
          },
          {
            foreignKeyName: "segments_transcript_id_fkey"
            columns: ["transcript_id"]
            isOneToOne: false
            referencedRelation: "transcripts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "segments_transcript_speaker_fk"
            columns: ["transcript_id", "speaker_id"]
            isOneToOne: false
            referencedRelation: "speakers"
            referencedColumns: ["transcript_id", "id"]
          },
        ]
      }
      speakers: {
        Row: {
          created_at: string
          custom_label: string | null
          diarization_index: number | null
          id: string
          ordinal: number
          person_id: string | null
          transcript_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          custom_label?: string | null
          diarization_index?: number | null
          id?: string
          ordinal: number
          person_id?: string | null
          transcript_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          custom_label?: string | null
          diarization_index?: number | null
          id?: string
          ordinal?: number
          person_id?: string | null
          transcript_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "speakers_person_owner_fk"
            columns: ["person_id", "user_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "speakers_transcript_owner_fk"
            columns: ["transcript_id", "user_id"]
            isOneToOne: false
            referencedRelation: "transcripts"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      tags: {
        Row: {
          color: string
          created_at: string
          id: string
          name: string
          updated_at: string
          user_id: string
        }
        Insert: {
          color: string
          created_at?: string
          id?: string
          name: string
          updated_at?: string
          user_id: string
        }
        Update: {
          color?: string
          created_at?: string
          id?: string
          name?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tags_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["id"]
          },
        ]
      }
      transcript_tags: {
        Row: {
          created_at: string
          tag_id: string
          transcript_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          tag_id: string
          transcript_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          tag_id?: string
          transcript_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "transcript_tags_tag_owner_fk"
            columns: ["tag_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tags"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "transcript_tags_transcript_owner_fk"
            columns: ["transcript_id", "user_id"]
            isOneToOne: false
            referencedRelation: "transcripts"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      transcripts: {
        Row: {
          created_at: string
          detect_speakers: boolean
          duration_seconds: number | null
          engine: string
          engine_model: string | null
          id: string
          keep_filler_words: boolean | null
          language: string
          mask_profanity: boolean
          project_id: string | null
          source_object_key: string | null
          status: string
          title: string | null
          updated_at: string
          upload_intent_id: string | null
          user_id: string
          waveform_object_key: string | null
          waveform_points_per_second: number | null
          waveform_status: string
          waveform_version: number | null
        }
        Insert: {
          created_at?: string
          detect_speakers?: boolean
          duration_seconds?: number | null
          engine?: string
          engine_model?: string | null
          id?: string
          keep_filler_words?: boolean | null
          language?: string
          mask_profanity?: boolean
          project_id?: string | null
          source_object_key?: string | null
          status?: string
          title?: string | null
          updated_at?: string
          upload_intent_id?: string | null
          user_id: string
          waveform_object_key?: string | null
          waveform_points_per_second?: number | null
          waveform_status?: string
          waveform_version?: number | null
        }
        Update: {
          created_at?: string
          detect_speakers?: boolean
          duration_seconds?: number | null
          engine?: string
          engine_model?: string | null
          id?: string
          keep_filler_words?: boolean | null
          language?: string
          mask_profanity?: boolean
          project_id?: string | null
          source_object_key?: string | null
          status?: string
          title?: string | null
          updated_at?: string
          upload_intent_id?: string | null
          user_id?: string
          waveform_object_key?: string | null
          waveform_points_per_second?: number | null
          waveform_status?: string
          waveform_version?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "transcripts_project_fk"
            columns: ["project_id", "user_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "transcripts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "app_users"
            referencedColumns: ["id"]
          },
        ]
      }
      watchlist: {
        Row: {
          canonical: string
          created_at: string
          id: string
          term: string
          transcript_id: string
          updated_at: string
        }
        Insert: {
          canonical: string
          created_at?: string
          id?: string
          term: string
          transcript_id: string
          updated_at?: string
        }
        Update: {
          canonical?: string
          created_at?: string
          id?: string
          term?: string
          transcript_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "watchlist_transcript_id_fkey"
            columns: ["transcript_id"]
            isOneToOne: false
            referencedRelation: "transcripts"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_receipts: {
        Row: {
          attempt_id: string
          claimed_at: string
          id: string
          last_error: string | null
          processed_at: string | null
          provider: string
          received_at: string
          request_id: string
          status: string
          transcript_id: string | null
        }
        Insert: {
          attempt_id?: string
          claimed_at?: string
          id?: string
          last_error?: string | null
          processed_at?: string | null
          provider?: string
          received_at?: string
          request_id: string
          status?: string
          transcript_id?: string | null
        }
        Update: {
          attempt_id?: string
          claimed_at?: string
          id?: string
          last_error?: string | null
          processed_at?: string | null
          provider?: string
          received_at?: string
          request_id?: string
          status?: string
          transcript_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "webhook_receipts_transcript_id_fkey"
            columns: ["transcript_id"]
            isOneToOne: false
            referencedRelation: "transcripts"
            referencedColumns: ["id"]
          },
        ]
      }
      words: {
        Row: {
          confidence: number | null
          created_at: string
          end_ms: number
          id: string
          order_index: number
          paragraph_index: number | null
          punctuated_text: string | null
          segment_id: string
          sentence_end: boolean
          speaker: number | null
          speaker_confidence: number | null
          start_ms: number
          text: string
          updated_at: string
        }
        Insert: {
          confidence?: number | null
          created_at?: string
          end_ms: number
          id?: string
          order_index?: number
          paragraph_index?: number | null
          punctuated_text?: string | null
          segment_id: string
          sentence_end?: boolean
          speaker?: number | null
          speaker_confidence?: number | null
          start_ms: number
          text: string
          updated_at?: string
        }
        Update: {
          confidence?: number | null
          created_at?: string
          end_ms?: number
          id?: string
          order_index?: number
          paragraph_index?: number | null
          punctuated_text?: string | null
          segment_id?: string
          sentence_end?: boolean
          speaker?: number | null
          speaker_confidence?: number | null
          start_ms?: number
          text?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "words_segment_id_fkey"
            columns: ["segment_id"]
            isOneToOne: false
            referencedRelation: "segments"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      person_appearances: {
        Row: {
          person_id: string | null
          segment_count: number | null
          transcript_id: string | null
          user_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "speakers_person_owner_fk"
            columns: ["person_id", "user_id"]
            isOneToOne: false
            referencedRelation: "people"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "speakers_transcript_owner_fk"
            columns: ["transcript_id", "user_id"]
            isOneToOne: false
            referencedRelation: "transcripts"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
    }
    Functions: {
      add_transcript_tag: {
        Args: { p_tag_id: string; p_transcript_id: string }
        Returns: undefined
      }
      apply_segment_speaker_changes: {
        Args: { p_changes: Json; p_transcript_id: string }
        Returns: {
          segment_id: string
          speaker_id: string
        }[]
      }
      begin_project_delete: {
        Args: { p_id: string }
        Returns: {
          media_keys: string[]
          project_ids: string[]
          result_keys: string[]
          transcript_ids: string[]
          waveform_keys: string[]
        }[]
      }
      check_merge_request: {
        Args: {
          p_person_ids: string[]
          p_survivor_id: string
          p_user_id: string
        }
        Returns: undefined
      }
      correct_segments_to_person: {
        Args: {
          p_changes: Json
          p_new_person_id?: string
          p_new_person_name?: string
          p_person_id?: string
          p_transcript_id: string
        }
        Returns: Json
      }
      create_local_speaker: {
        Args: {
          p_changes: Json
          p_custom_label: string
          p_speaker_id: string
          p_transcript_id: string
        }
        Returns: Json
      }
      create_person: {
        Args: { p_name: string }
        Returns: {
          created_at: string
          hidden: boolean
          id: string
          name: string
          organisation_id: string | null
          preferred_color: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "people"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_transcript_speaker: {
        Args: {
          p_custom_label: string
          p_speaker_id?: string
          p_transcript_id: string
          p_user_id: string
        }
        Returns: {
          created_at: string
          custom_label: string | null
          diarization_index: number | null
          id: string
          ordinal: number
          person_id: string | null
          transcript_id: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "speakers"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_transcript_tag: {
        Args: {
          p_color: string
          p_name: string
          p_tag_id: string
          p_transcript_id: string
        }
        Returns: Json
      }
      current_user_id: { Args: never; Returns: string }
      delete_organisation: {
        Args: { p_organisation_id: string }
        Returns: undefined
      }
      delete_person: { Args: { p_person_id: string }; Returns: undefined }
      delete_tag: { Args: { p_tag_id: string }; Returns: boolean }
      delete_transcript: { Args: { p_id: string }; Returns: undefined }
      editor_create_person: {
        Args: { p_name: string; p_person_id?: string; p_user_id: string }
        Returns: string
      }
      editor_people_context: {
        Args: { p_transcript_id: string }
        Returns: Json
      }
      finish_project_delete: {
        Args: { p_id: string; p_transcript_ids: string[] }
        Returns: {
          deleted_projects: number
          deleted_transcripts: number
        }[]
      }
      get_editor_segment_snapshot: {
        Args: { p_transcript_id: string }
        Returns: Json
      }
      link_transcript_source: {
        Args: {
          p_expected_title?: string
          p_key: string
          p_title?: string
          p_transcript_id: string
        }
        Returns: undefined
      }
      list_person_appearances: { Args: { p_person_id: string }; Returns: Json }
      lock_speaker_identity_writes: {
        Args: { p_user_id: string }
        Returns: undefined
      }
      merge_people: {
        Args: {
          p_expected_preview: Json
          p_person_ids: string[]
          p_survivor_id: string
        }
        Returns: {
          created_at: string
          hidden: boolean
          id: string
          name: string
          organisation_id: string | null
          preferred_color: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "people"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      merge_people_preview: {
        Args: { p_person_ids: string[]; p_survivor_id: string }
        Returns: Json
      }
      merge_tags: { Args: { p_from: string; p_into: string }; Returns: Json }
      people_directory: { Args: never; Returns: Json }
      project_branch_ids: {
        Args: { p_id: string; p_user: string }
        Returns: string[]
      }
      project_branch_inventory: {
        Args: { p_project_ids: string[]; p_user: string }
        Returns: {
          media_keys: string[]
          result_keys: string[]
          transcript_ids: string[]
          waveform_keys: string[]
        }[]
      }
      project_branch_transcript_count: {
        Args: { p_id: string }
        Returns: number
      }
      project_people: { Args: { p_project_id: string }; Returns: Json }
      project_speaker_summaries: {
        Args: {
          p_include_descendants: boolean
          p_preview_limit?: number
          p_project_ids: string[]
        }
        Returns: {
          preview: Json
          project_id: string
          speaker_count: number
        }[]
      }
      reassign_segments: {
        Args: { p_changes: Json; p_transcript_id: string }
        Returns: {
          segment_id: string
          speaker_id: string
        }[]
      }
      rejoin_segments: {
        Args: {
          p_expected_next_revision: number
          p_expected_next_speaker_id: string
          p_expected_next_text: string
          p_expected_revision: number
          p_expected_speaker_id: string
          p_expected_text: string
          p_next_first_word_id: string
          p_next_segment_id: string
          p_segment_id: string
          p_text: string
        }
        Returns: {
          algo_version: string
          created_at: string
          diarization_index: number | null
          end_ms: number
          id: string
          is_edited: boolean
          is_filler: boolean
          revision: number
          speaker_id: string | null
          start_ms: number
          text: string
          transcript_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "segments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      remove_person_from_transcript: {
        Args: { p_person_id: string; p_transcript_id: string }
        Returns: Json
      }
      remove_transcript_tag: {
        Args: { p_tag_id: string; p_transcript_id: string }
        Returns: undefined
      }
      rename_organisation: {
        Args: {
          p_expected_name: string
          p_name: string
          p_organisation_id: string
        }
        Returns: {
          created_at: string
          id: string
          name: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "organisations"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      rename_person_guarded: {
        Args: { p_expected_name: string; p_name: string; p_person_id: string }
        Returns: {
          created_at: string
          hidden: boolean
          id: string
          name: string
          organisation_id: string | null
          preferred_color: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "people"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      rename_tag: {
        Args: { p_expected_name: string; p_name: string; p_tag_id: string }
        Returns: {
          color: string
          created_at: string
          id: string
          name: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "tags"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      require_completed_transcript: {
        Args: { p_transcript_id: string; p_user_id: string }
        Returns: undefined
      }
      restore_created_person: {
        Args: {
          p_changes: Json
          p_name: string
          p_person_id: string
          p_preferred_color: string
          p_speaker_id: string
          p_transcript_id: string
        }
        Returns: Json
      }
      save_transcript_segments: {
        Args: { p_job_id: string; p_payload: Json; p_transcript_id: string }
        Returns: Json
      }
      set_person_color: {
        Args: { p_color: string; p_expected_color: string; p_person_id: string }
        Returns: {
          created_at: string
          hidden: boolean
          id: string
          name: string
          organisation_id: string | null
          preferred_color: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "people"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_person_hidden: {
        Args: { p_hidden: boolean; p_person_id: string }
        Returns: {
          created_at: string
          hidden: boolean
          id: string
          name: string
          organisation_id: string | null
          preferred_color: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "people"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_person_organisation: {
        Args: {
          p_expected_organisation_id: string
          p_new_organisation_name?: string
          p_organisation_id?: string
          p_person_id: string
        }
        Returns: Json
      }
      set_segment_texts_guarded: {
        Args: { p_edits: Json }
        Returns: {
          algo_version: string
          created_at: string
          diarization_index: number | null
          end_ms: number
          id: string
          is_edited: boolean
          is_filler: boolean
          revision: number
          speaker_id: string | null
          start_ms: number
          text: string
          transcript_id: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "segments"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      set_speaker_custom_label: {
        Args: {
          p_custom_label: string
          p_expected_custom_label: string
          p_speaker_id: string
        }
        Returns: {
          created_at: string
          custom_label: string | null
          diarization_index: number | null
          id: string
          ordinal: number
          person_id: string | null
          transcript_id: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "speakers"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_tag_color: {
        Args: { p_color: string; p_expected_color: string; p_tag_id: string }
        Returns: {
          color: string
          created_at: string
          id: string
          name: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "tags"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      sorted_distinct: { Args: { p_values: unknown }; Returns: unknown }
      speaker_palette: { Args: never; Returns: string[] }
      split_segment: {
        Args: {
          p_expected_revision: number
          p_expected_speaker_id: string
          p_expected_text: string
          p_first_text: string
          p_new_segment_id: string
          p_second_text: string
          p_segment_id: string
          p_split_word_id: string
        }
        Returns: {
          algo_version: string
          created_at: string
          diarization_index: number | null
          end_ms: number
          id: string
          is_edited: boolean
          is_filler: boolean
          revision: number
          speaker_id: string | null
          start_ms: number
          text: string
          transcript_id: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "segments"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      transcript_delete_inventory: {
        Args: { p_ids: string[] }
        Returns: {
          media_keys: string[]
          result_keys: string[]
          waveform_keys: string[]
        }[]
      }
      transcript_folder_objects: {
        Args: { p_transcript_ids: string[]; p_user: string }
        Returns: {
          bucket_id: string
          name: string
        }[]
      }
      transition_job_status: {
        Args: {
          p_context?: string
          p_extra_fields?: Json
          p_job_id: string
          p_metadata?: Json
          p_to_status: string
        }
        Returns: Json
      }
      undo_created_person_action: {
        Args: {
          p_changes: Json
          p_expected_color: string
          p_expected_name: string
          p_person_id: string
          p_speaker_id: string
          p_transcript_id: string
        }
        Returns: undefined
      }
      undo_created_tag: {
        Args: { p_tag_id: string; p_transcript_id: string }
        Returns: string
      }
      update_transcript_title_guarded: {
        Args: {
          p_expected_title: string
          p_title: string
          p_transcript_id: string
        }
        Returns: {
          created_at: string
          detect_speakers: boolean
          duration_seconds: number | null
          engine: string
          engine_model: string | null
          id: string
          keep_filler_words: boolean | null
          language: string
          mask_profanity: boolean
          project_id: string | null
          source_object_key: string | null
          status: string
          title: string | null
          updated_at: string
          upload_intent_id: string | null
          user_id: string
          waveform_object_key: string | null
          waveform_points_per_second: number | null
          waveform_status: string
          waveform_version: number | null
        }
        SetofOptions: {
          from: "*"
          to: "transcripts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const

