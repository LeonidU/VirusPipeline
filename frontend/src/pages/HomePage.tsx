// frontend/src/pages/HomePage.tsx
import React from 'react';
import { FileText, Upload, Activity, BarChart3, ChevronRight, CheckCircle } from 'lucide-react';

interface HomePageProps {
  setCurrentPage: (page: string) => void;
}

const HomePage: React.FC<HomePageProps> = ({ setCurrentPage }) => {
  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 to-green-100">
      <div className="max-w-4xl mx-auto px-4 py-16">
        <div className="text-center mb-12">
          <div className="inline-flex items-center justify-center w-24 h-24 bg-green-600 rounded-full mb-6">
            <FileText className="w-12 h-12 text-white" />
          </div>
          <h1 className="text-5xl font-bold text-gray-900 mb-4">
            Welcome to Virus Genome Analysis Pipeline
          </h1>
          <p className="text-xl text-gray-700 mb-8">
            Advanced bioinformatics pipeline for rapid identification and analysis of viral genomes
          </p>
        </div>

        <div className="grid md:grid-cols-3 gap-6 mb-12">
          <div className="bg-white rounded-lg shadow-lg p-6 hover:shadow-xl transition-shadow">
            <div className="flex items-center justify-center w-12 h-12 bg-green-100 rounded-lg mb-4">
              <Upload className="w-6 h-6 text-green-600" />
            </div>
            <h3 className="text-lg font-semibold text-gray-900 mb-2">Upload Sequences</h3>
            <p className="text-gray-600 mb-4">
              Submit FASTA or FASTQ files containing viral genome sequences for analysis
            </p>
            <button
              onClick={() => setCurrentPage('pipeline')}
              className="text-green-600 font-medium flex items-center hover:text-green-700"
            >
              Get Started <ChevronRight className="w-4 h-4 ml-1" />
            </button>
          </div>

          <div className="bg-white rounded-lg shadow-lg p-6 hover:shadow-xl transition-shadow">
            <div className="flex items-center justify-center w-12 h-12 bg-green-100 rounded-lg mb-4">
              <Activity className="w-6 h-6 text-green-600" />
            </div>
            <h3 className="text-lg font-semibold text-gray-900 mb-2">Real-time Monitoring</h3>
            <p className="text-gray-600 mb-4">
              Track your analysis progress with live updates and detailed status information
            </p>
            <button
              onClick={() => setCurrentPage('monitor')}
              className="text-green-600 font-medium flex items-center hover:text-green-700"
            >
              Monitor Tasks <ChevronRight className="w-4 h-4 ml-1" />
            </button>
          </div>

          <div className="bg-white rounded-lg shadow-lg p-6 hover:shadow-xl transition-shadow">
            <div className="flex items-center justify-center w-12 h-12 bg-green-100 rounded-lg mb-4">
              <BarChart3 className="w-6 h-6 text-green-600" />
            </div>
            <h3 className="text-lg font-semibold text-gray-900 mb-2">Comprehensive Results</h3>
            <p className="text-gray-600 mb-4">
              View detailed analysis results including species identification and phylogenetic trees
            </p>
            <button
              onClick={() => setCurrentPage('results')}
              className="text-green-600 font-medium flex items-center hover:text-green-700"
            >
              View Results <ChevronRight className="w-4 h-4 ml-1" />
            </button>
          </div>
        </div>

        <div className="bg-green-600 text-white rounded-lg p-8">
          <h2 className="text-2xl font-bold mb-4">Pipeline Features</h2>
          <div className="grid md:grid-cols-2 gap-4">
            <div className="flex items-start">
              <CheckCircle className="w-5 h-5 mr-3 mt-1 flex-shrink-0" />
              <div>
                <h4 className="font-semibold">High-throughput Analysis</h4>
                <p className="text-green-100">Process multiple sequences simultaneously</p>
              </div>
            </div>
            <div className="flex items-start">
              <CheckCircle className="w-5 h-5 mr-3 mt-1 flex-shrink-0" />
              <div>
                <h4 className="font-semibold">Accurate Identification</h4>
                <p className="text-green-100">Advanced algorithms for precise species detection</p>
              </div>
            </div>
            <div className="flex items-start">
              <CheckCircle className="w-5 h-5 mr-3 mt-1 flex-shrink-0" />
              <div>
                <h4 className="font-semibold">Phylogenetic Analysis</h4>
                <p className="text-green-100">Generate evolutionary relationship trees</p>
              </div>
            </div>
            <div className="flex items-start">
              <CheckCircle className="w-5 h-5 mr-3 mt-1 flex-shrink-0" />
              <div>
                <h4 className="font-semibold">Mutation Detection</h4>
                <p className="text-green-100">Identify genetic variations and mutations</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default HomePage;