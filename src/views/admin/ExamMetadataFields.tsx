import React from 'react';
import { ExamHeaderMetadata } from '../../models/types';

interface ExamMetadataFieldsProps {
  metadata: ExamHeaderMetadata;
  onChange: (metadata: ExamHeaderMetadata) => void;
  idPrefix: string;
}

export const ExamMetadataFields: React.FC<ExamMetadataFieldsProps> = ({
  metadata,
  onChange,
  idPrefix
}) => {
  const updateText = (key: keyof Omit<ExamHeaderMetadata, 'durationMinutes'>, value: string) => {
    onChange({ ...metadata, [key]: value });
  };

  return (
    <div className="exam-metadata-fields">
      <label htmlFor={`${idPrefix}-title`}>
        Tên đề thi / môn học
        <input
          id={`${idPrefix}-title`}
          type="text"
          value={metadata.examTitle}
          maxLength={120}
          required
          onChange={event => updateText('examTitle', event.target.value)}
        />
      </label>
      <label htmlFor={`${idPrefix}-code`}>
        Số hiệu đề
        <input
          id={`${idPrefix}-code`}
          type="text"
          value={metadata.examCode}
          maxLength={60}
          required
          onChange={event => updateText('examCode', event.target.value)}
        />
      </label>
      <label htmlFor={`${idPrefix}-department`}>
        Bộ môn
        <input
          id={`${idPrefix}-department`}
          type="text"
          value={metadata.departmentName}
          maxLength={120}
          required
          onChange={event => updateText('departmentName', event.target.value)}
        />
      </label>
      <label htmlFor={`${idPrefix}-level`}>
        Hệ đào tạo
        <input
          id={`${idPrefix}-level`}
          type="text"
          value={metadata.educationLevel}
          maxLength={80}
          required
          onChange={event => updateText('educationLevel', event.target.value)}
        />
      </label>
      <label htmlFor={`${idPrefix}-type`}>
        Hình thức thi
        <input
          id={`${idPrefix}-type`}
          type="text"
          value={metadata.examType}
          maxLength={80}
          required
          onChange={event => updateText('examType', event.target.value)}
        />
      </label>
      <label htmlFor={`${idPrefix}-duration`}>
        Thời gian (phút)
        <input
          id={`${idPrefix}-duration`}
          type="number"
          min={1}
          max={600}
          step={1}
          value={metadata.durationMinutes || ''}
          required
          onChange={event =>
            onChange({ ...metadata, durationMinutes: Number(event.target.value) || 0 })
          }
        />
      </label>
    </div>
  );
};
