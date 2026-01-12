// frontend/src/components/pipeline/JsonEditor.tsx
import React, { useState } from 'react';

interface JsonEditorProps {
  value: object;
  onChange: (value: object) => void;
  disabled?: boolean;
}

export const JsonEditor: React.FC<JsonEditorProps> = ({ 
  value, 
  onChange, 
  disabled = false 
}) => {
  const [jsonString, setJsonString] = useState(JSON.stringify(value, null, 2));
  const [error, setError] = useState<string | null>(null);

  const handleChange = (newValue: string) => {
    setJsonString(newValue);
    try {
      const parsed = JSON.parse(newValue);
      onChange(parsed);
      setError(null);
    } catch (e) {
      setError('Invalid JSON format');
    }
  };

  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-2">
        Advanced Configuration (JSON)
      </label>
      <textarea
        value={jsonString}
        onChange={(e) => handleChange(e.target.value)}
        disabled={disabled}
        className={`w-full h-48 font-mono text-sm border rounded px-3 py-2 focus:outline-none ${
          error ? 'border-red-500' : 'border-gray-300 focus:border-green-500'
        }`}
      />
      {error && (
        <p className="mt-1 text-sm text-red-600">{error}</p>
      )}
    </div>
  );
};